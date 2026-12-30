import { insertRows, type Db } from "@/backend/db";
import { isEqual } from "@/lib/rebase";
import type { OwnTags, ShopTags, SpendingTags, TaggedBy } from "@/lib/spending-tags";

/**
 * Tags on shops and purchases. The app thinks of a shop as one entry with a path and a few
 * answers; here each of those is a tag of its own, with who chose it.
 */
type Entry = Partial<ShopTags> & OwnTags;
interface TagRow { id: string; angle: string; parent_id: string | null; name: string }
interface Link { owner: string; shop: string | null; tag_id: string; made_by: "ai" | TaggedBy; is_unsure: boolean }

const PATH = "what";
const SHOP = "shop";

const readTagRows = (db: Db) => db.query<TagRow>("select id, angle, parent_id, name from tags");

function readEntries(links: Link[], tags: Map<string, TagRow>): Map<string, Entry> {
  const pathOf = (tag: TagRow | undefined): string[] => (tag ? [...pathOf(tags.get(tag.parent_id ?? "")), tag.name] : []);
  const entries = new Map<string, Entry>();
  for (const { owner, shop, tag_id, made_by, is_unsure } of links) {
    const tag = tags.get(tag_id)!;
    const entry: Entry = entries.get(owner) ?? (shop === null ? {} : { name: shop });
    entries.set(owner, entry);
    if (tag.angle === PATH) Object.assign(entry, { path: pathOf(tag), unsure: is_unsure });
    else if (tag.angle === SHOP) entry.shop = tag.name;
    else entry.tags = { ...entry.tags, [tag.angle]: tag.name };
    // One tag chosen by a person is enough to leave the whole description alone.
    if (made_by === "person" || (made_by === "rule" && !entry.by)) entry.by = made_by;
  }
  return entries;
}

/** Undefined when nothing has been described. Purchases go by their database id. */
export async function loadTags(db: Db): Promise<SpendingTags | undefined> {
  const tags = new Map((await readTagRows(db)).map((tag) => [tag.id, tag]));
  if (tags.size === 0) return undefined;
  const shops = await db.query<Link>(
    `select m.key as owner, m.name as shop, t.tag_id, t.made_by, t.is_unsure
     from merchant_tags t join merchants m on m.id = t.merchant_id order by m.key, t.tag_id`);
  const own = await db.query<Link>(
    "select transaction_id as owner, null as shop, tag_id, made_by, is_unsure from transaction_tags order by transaction_id, tag_id");
  if (shops.length + own.length === 0) return undefined;

  const labels = await db.query<{ id: string; label: string }>("select id, label from tag_angles order by sort_order, id");
  const used = new Set([...shops, ...own].map(({ tag_id }) => tags.get(tag_id)!.angle));
  const unnamed = [...used].filter((id) => id !== PATH && id !== SHOP && !labels.some((angle) => angle.id === id)).sort();
  return {
    angles: [...labels, ...unnamed.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }))],
    shops: Object.fromEntries([...readEntries(shops, tags)].flatMap(([key, { name = key, path, tags = {}, unsure = false, by }]) =>
      path ? [[key, { name, path, tags, unsure, ...(by && { by }) }]] : [])),
    own: Object.fromEntries(readEntries(own, tags)),
  };
}

/** Makes the tags what the app says they are. Purchases that aren't here any more are passed over. */
export async function saveTags(db: Db, spaceId: string, wanted: SpendingTags, toRow: (appId: string) => string): Promise<void> {
  const present = new Set((await db.query<{ id: string }>(
    "select id from transactions where id = any($1::uuid[])", [Object.keys(wanted.own).map(toRow)])).map(({ id }) => id));
  const own = Object.fromEntries(Object.entries(wanted.own).flatMap(([id, entry]) => (present.has(toRow(id)) ? [[toRow(id), entry]] : [])));
  // Every change to a purchase sends the tags along, and they are nearly always the same.
  const before = (await loadTags(db)) ?? { angles: [], shops: {}, own: {} };
  if (isEqual(before, { ...wanted, own })) return;

  await db.query("delete from tag_angles");
  await insertRows(db, "tag_angles", { space_id: "uuid", id: "text", label: "text", sort_order: "int" },
    wanted.angles.map(({ id, label }, index) => ({ space_id: spaceId, id, label, sort_order: index })), "on conflict do nothing");

  const nameOf = (angle: string, parent: string | null, name: string) => JSON.stringify([angle, parent, name]);
  const known = new Map((await readTagRows(db)).map(({ id, angle, parent_id, name }) => [nameOf(angle, parent_id, name), id]));
  const used = new Set<string>();
  const added: object[] = [];
  const tagFor = (angle: string, path: string[]): string => {
    let parent: string | null = null;
    for (const name of path) {
      const key = nameOf(angle, parent, name);
      let id = known.get(key);
      if (!id) {
        id = crypto.randomUUID();
        known.set(key, id);
        added.push({ id, space_id: spaceId, angle, parent_id: parent, name });
      }
      used.add(id);
      parent = id;
    }
    return parent!;
  };
  const link = ({ path, unsure = false, tags = {}, shop, by }: Entry) => [
    ...(path?.length ? [{ tag_id: tagFor(PATH, path), is_unsure: unsure }] : []),
    ...(shop ? [{ tag_id: tagFor(SHOP, [shop]), is_unsure: false }] : []),
    ...Object.entries(tags).map(([angle, value]) => ({ tag_id: tagFor(angle, [value]), is_unsure: false })),
  ].map((row) => ({ ...row, space_id: spaceId, made_by: by ?? "ai" }));

  await insertRows(db, "merchants", { space_id: "uuid", key: "text", name: "text" },
    Object.entries(wanted.shops).map(([key, { name }]) => ({ space_id: spaceId, key, name })),
    "on conflict (space_id, key) do update set name = excluded.name where merchants.name <> excluded.name");
  const merchants = new Map((await db.query<{ id: string; key: string }>("select id, key from merchants")).map(({ id, key }) => [key, id]));
  const shopLinks = Object.entries(wanted.shops).flatMap(([key, entry]) => link(entry).map((row) => ({ ...row, merchant_id: merchants.get(key) })));
  const ownLinks = Object.entries(own).flatMap(([id, entry]) => link(entry).map((row) => ({ ...row, transaction_id: id })));

  await insertRows(db, "tags", { id: "uuid", space_id: "uuid", angle: "text", parent_id: "uuid", name: "text" }, added);
  for (const [table, owner, rows] of [["merchant_tags", "merchant_id", shopLinks], ["transaction_tags", "transaction_id", ownLinks]] as const) {
    await db.query(
      `delete from ${table} t where not exists (
         select 1 from jsonb_to_recordset($1::jsonb) as w(${owner} uuid, tag_id uuid) where w.${owner} = t.${owner} and w.tag_id = t.tag_id)`,
      [JSON.stringify(rows)]);
    await insertRows(db, table, { space_id: "uuid", [owner]: "uuid", tag_id: "uuid", made_by: "text", is_unsure: "boolean" }, [...rows],
      `on conflict (${owner}, tag_id) do update set made_by = excluded.made_by, is_unsure = excluded.is_unsure
         where (${table}.made_by, ${table}.is_unsure) is distinct from (excluded.made_by, excluded.is_unsure)`);
  }
  await db.query("delete from tags where not (id = any($1::uuid[]))", [[...used]]);
}

import { insertRows, type Db } from "@/backend/db";
import type { LensAngle } from "@/lib/lens";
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

const SHOP_LINKS = `select m.key as owner, m.name as shop, t.tag_id, t.made_by, t.is_unsure
     from merchant_tags t join merchants m on m.id = t.merchant_id`;
const OWN_LINKS = "select transaction_id as owner, null as shop, tag_id, made_by, is_unsure from transaction_tags";

const toShops = (links: Link[], tags: Map<string, TagRow>): [string, ShopTags][] =>
  [...readEntries(links, tags)].flatMap(([key, { name = key, path, tags = {}, unsure = false, by }]) =>
    path ? [[key, { name, path, tags, unsure, ...(by && { by }) }]] : []);

/** Undefined when nothing has been described. Purchases go by their database id. */
export async function loadTags(db: Db): Promise<SpendingTags | undefined> {
  const tags = new Map((await readTagRows(db)).map((tag) => [tag.id, tag]));
  if (tags.size === 0) return undefined;
  const shops = await db.query<Link>(`${SHOP_LINKS} order by m.key, t.tag_id`);
  const own = await db.query<Link>(`${OWN_LINKS} order by transaction_id, tag_id`);
  if (shops.length + own.length === 0) return undefined;
  return {
    angles: nameAngles(await readAngles(db), new Set([...shops, ...own].map(({ tag_id }) => tags.get(tag_id)!.angle))),
    shops: Object.fromEntries(toShops(shops, tags)),
    own: Object.fromEntries(readEntries(own, tags)),
  };
}

const readAngles = (db: Db) => db.query<LensAngle>("select id, label from tag_angles order by sort_order, id");

function nameAngles(labels: LensAngle[], used: Set<string>): LensAngle[] {
  const unnamed = [...used].filter((id) => id !== PATH && id !== SHOP && !labels.some((angle) => angle.id === id)).sort();
  return [...labels, ...unnamed.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }))];
}

/** Only some shops, by key, and some purchases, by database id. */
export async function loadSomeTags(db: Db, keys: string[], purchases: string[]) {
  const tags = new Map((await readTagRows(db)).map((tag) => [tag.id, tag]));
  const shops = keys.length === 0 ? [] : await db.query<Link>(`${SHOP_LINKS} where m.key = any($1::text[]) order by m.key, t.tag_id`, [keys]);
  const own = purchases.length === 0 ? [] : await db.query<Link>(`${OWN_LINKS} where transaction_id = any($1::uuid[]) order by transaction_id, tag_id`, [purchases]);
  return { shops: new Map(toShops(shops, tags)), own: new Map<string, OwnTags>(readEntries(own, tags)) };
}

export async function loadAngles(db: Db): Promise<LensAngle[]> {
  const used = await db.query<{ angle: string }>("select distinct angle from tags");
  return nameAngles(await readAngles(db), new Set(used.map(({ angle }) => angle)));
}

/** Finds the tag for each word, and remembers the ones that have to be added. */
async function createTagger(db: Db, spaceId: string) {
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
  return { link, used, add: () => insertRows(db, "tags", { id: "uuid", space_id: "uuid", angle: "text", parent_id: "uuid", name: "text" }, added) };
}

const TABLES = [["merchant_tags", "merchant_id"], ["transaction_tags", "transaction_id"]] as const;

/**
 * Makes these entries what is said about these shops and purchases, and leaves every other
 * one alone. Null is nothing. Purchases go by their database id.
 */
export async function saveSomeTags(
  db: Db, spaceId: string,
  { angles, shops, own }: { angles: LensAngle[]; shops: Map<string, ShopTags | null>; own: Map<string, OwnTags | null> },
): Promise<void> {
  if (shops.size + own.size === 0) return;
  await insertRows(db, "tag_angles", { space_id: "uuid", id: "text", label: "text", sort_order: "int" },
    angles.map(({ id, label }) => ({ space_id: spaceId, id, label, sort_order: 100 })), "on conflict do nothing");
  await insertRows(db, "merchants", { space_id: "uuid", key: "text", name: "text" },
    [...shops].flatMap(([key, entry]) => (entry ? [{ space_id: spaceId, key, name: entry.name }] : [])),
    "on conflict (space_id, key) do update set name = excluded.name where merchants.name <> excluded.name");
  const merchants = new Map((await db.query<{ id: string; key: string }>("select id, key from merchants where key = any($1::text[])", [[...shops.keys()]]))
    .map(({ id, key }) => [key, id]));
  const tagger = await createTagger(db, spaceId);
  const rows = {
    merchant_tags: [...shops].flatMap(([key, entry]) => (entry ? tagger.link(entry).map((row) => ({ ...row, merchant_id: merchants.get(key) })) : [])),
    transaction_tags: [...own].flatMap(([id, entry]) => (entry ? tagger.link(entry).map((row) => ({ ...row, transaction_id: id })) : [])),
  };
  await tagger.add();
  for (const [table, owner] of TABLES) {
    const owners = table === "merchant_tags" ? [...merchants.values()] : [...own.keys()];
    if (owners.length === 0) continue;
    await db.query(`delete from ${table} where ${owner} = any($1::uuid[])`, [owners]);
    await insertRows(db, table, { space_id: "uuid", [owner]: "uuid", tag_id: "uuid", made_by: "text", is_unsure: "boolean" }, rows[table]);
  }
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

  const { link, used, add } = await createTagger(db, spaceId);

  await insertRows(db, "merchants", { space_id: "uuid", key: "text", name: "text" },
    Object.entries(wanted.shops).map(([key, { name }]) => ({ space_id: spaceId, key, name })),
    "on conflict (space_id, key) do update set name = excluded.name where merchants.name <> excluded.name");
  const merchants = new Map((await db.query<{ id: string; key: string }>("select id, key from merchants")).map(({ id, key }) => [key, id]));
  const shopLinks = Object.entries(wanted.shops).flatMap(([key, entry]) => link(entry).map((row) => ({ ...row, merchant_id: merchants.get(key) })));
  const ownLinks = Object.entries(own).flatMap(([id, entry]) => link(entry).map((row) => ({ ...row, transaction_id: id })));

  await add();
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (id: string) => UUID.test(id);

/** The app’s ids are UUIDs, except old and imported ones. Those always turn into the same UUID, a different one for each person. */
export function toUuid(id: string, spaceId: string): string {
  if (UUID.test(id)) return id.toLowerCase();
  const text = `${spaceId}/${id}`;
  let hex = "";
  for (let part = 0; part < 4; part += 1) {
    let hash = 0x811c9dc5 ^ (part * 0x9e3779b1);
    for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
    hex += (hash >>> 0).toString(16).padStart(8, "0");
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

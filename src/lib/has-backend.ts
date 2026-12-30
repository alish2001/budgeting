/** Off unless the site is built for a database, so nothing changes without one. */
export const HAS_BACKEND = process.env.NEXT_PUBLIC_BACKEND === "on";

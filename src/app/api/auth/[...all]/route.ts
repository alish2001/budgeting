import { getServer } from "@/backend/server";

const handle = async (request: Request) =>
  getServer()?.auth.handler(request) ?? Response.json({ error: "No database" }, { status: 404 });

export { handle as GET, handle as POST };

# Only for running everything on one computer: `docker compose up`. Vercel doesn't use it.
FROM oven/bun:1.5.0
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
ENV NEXT_PUBLIC_BACKEND=on NEXT_TELEMETRY_DISABLED=1
RUN bun run build
CMD ["sh", "-c", "bun run db migrate && bun run db sample && bun run start"]

FROM node:22-alpine

RUN corepack enable && corepack prepare pnpm@9 --activate

WORKDIR /app

COPY . .

# Catatan: tanpa pnpm-lock.yaml ter-commit, install tidak bisa dikunci.
# Setelah lockfile di-commit, ganti menjadi: pnpm install --frozen-lockfile
RUN pnpm install --no-frozen-lockfile

RUN pnpm --filter @workspace/api-server build

# Setelah build (devDependencies dibutuhkan saat build)
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

# Perubahan schema database TIDAK lagi dijalankan otomatis saat start.
# Sebelumnya: drizzle-kit push --force || true (bisa menghapus kolom/data
# diam-diam dan kegagalannya disembunyikan). Lakukan migrasi secara terkontrol.
CMD ["sh", "-c", "cd /app/artifacts/api-server && pnpm start"]
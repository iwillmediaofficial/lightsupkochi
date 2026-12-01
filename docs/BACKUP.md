# Backups

The free Supabase plan has no automatic backups, so a GitHub Action
(`.github/workflows/backup.yml`) dumps the database every **Sunday at 02:00 IST**,
encrypts it (AES-256, your passphrase) and keeps it for **90 days** under
GitHub → Actions → "Database backup" → run → Artifacts.

Product photos and ID documents live in Cloudflare R2, not in the database
(R2 is durable storage; photos can also be re-uploaded).

## One-time setup (owner)
1. Supabase → **Connect** → *Session pooler* → copy the connection string and put your database password in it.
2. GitHub repo → Settings → Secrets and variables → Actions → **New repository secret**:
   - `SUPABASE_DB_URL` = that connection string
   - `BACKUP_PASSPHRASE` = a long passphrase. **Store it in your password manager — without it a backup cannot be opened.**
3. Actions → "Database backup" → **Run workflow** once to test.

## Restore
```bash
gpg --decrypt lightsupkochi-YYYY-MM-DD.dump.gpg > db.dump
pg_restore --clean --if-exists --no-owner --no-privileges -d "<connection string>" db.dump
```
Restore into a fresh Supabase project first if you only need to look something up.

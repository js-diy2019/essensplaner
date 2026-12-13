# Datenbank-Backups & Wiederherstellung

## Automatische Backups

`scripts/backup.sh` erzeugt `pg_dump`-Dumps (komprimiert) und rotiert sie:

- **täglich:** `backups/daily/essensplaner-YYYY-MM-DD.sql.gz` – die **neuesten 7** werden behalten
- **wöchentlich:** `backups/weekly/essensplaner-Wwwww.sql.gz` (Wochen-Snapshot, Standard montags) – die **neuesten 4** werden behalten
- optional **Offsite:** `OFFSITE_TARGET=user@host:/pfad` (rsync über SSH)

Aufruf auf dem VPS (cron/systemd-timer, täglich 03:15):

```cron
15 3 * * * cd /opt/essensplaner/app && BACKUP_DIR=/opt/essensplaner/backups \
  OFFSITE_TARGET=backup@example.org:/srv/backups/essensplaner ./scripts/backup.sh \
  >> /var/log/essensplaner-backup.log 2>&1
```

Dump-Quelle: `pg_dump` über `DATABASE_URL` (wenn vorhanden) oder der
`postgres`-Container des Produktions-Stacks. Jeder Dump wird vor dem
Ablegen per `gzip -t` geprüft.

## Wiederherstellung

```bash
# In eine frische, leere Datenbank:
DATABASE_URL='postgresql://user:pass@host:5432/target_db' \
  ./scripts/restore.sh backups/daily/essensplaner-YYYY-MM-DD.sql.gz
```

`restore.sh` verwirft Schemata `public` und `drizzle` im Ziel, lädt den Dump
(`psql` für `.sql.gz`, `pg_restore` für `.dump`) und zählt die Tabellen.
Danach App neu starten (`docker compose up -d --force-recreate web`).

> **Hinweis PostgreSQL-Version:** Dumps ab PostgreSQL 17 enthalten die
> Meta-Kommandos `\restrict`/`\unrestrict` (Schutz vor manipulierten Dumps).
> Für `restore.sh` mindestens `postgresql-client` ≥ 17 verwenden (Debian 13+),
> sonst meldet `psql` „invalid command".

Wiederherstellung in die **laufende** Produktiv-DB (Ausfall-Szenario):

```bash
docker compose --env-file .env -f docker/docker-compose.prod.yml stop web
./scripts/restore.sh backups/daily/essensplaner-YYYY-MM-DD.sql.gz "$DATABASE_URL"
docker compose --env-file .env -f docker/docker-compose.prod.yml up -d web
```

## Durchgeführter Restore-Test (M1)

Ausgeführt am 2026-12-13 in der Sandbox gegen PostgreSQL 19 mit den
tatsächlichen Projekt-Migrationen:

1. **Dump** der Entwicklungsdatenbank (`pg_dump -Fc`) – enthielt u. a. ein
   Rezept mit Zutatenzeile und Schritt.
2. **Zieldatenbank** `essensplaner_restore` frisch angelegt.
3. **Restore** mit `pg_restore --no-owner` (fehlerfrei).
4. **Verifikation:** Zeilenzahlen aller sechs Tabellen
   (`users`, `households`, `household_members`, `recipes`,
   `recipe_ingredient_lines`, `recipe_steps`) identisch; das wiederhergestellte
   Rezept, seine Zutat (inkl. Menge/Einheit) und sein Schritt byte-identisch
   zum Quelldatensatz.

Ergebnis: **RESTORE_VERIFIZIERT** – der Wiederherstellungsweg funktioniert
von der Dump-Erzeugung bis zur inhaltlichen Prüfung.

Wiederholung auf dem VPS: nach jedem Richtwechsel der Migrationslogik mindestens
vierteljährlich einen Dump in eine Testdatenbank restoren und die Zeilenzahlen
vergleichen (Prozedur wie oben).

# CyberQuest: Supabase-installatie

Solo spelen werkt altijd, ook zonder Supabase. Online Race Rush-rooms, accounts en
permanente voortgang hebben de stappen hieronder nodig.

## 1. SQL-migraties uitvoeren

Ga naar **Supabase Dashboard → SQL Editor → New query**. Plak de inhoud van elk
bestand en klik op **Run**, in deze volgorde:

| # | Bestand | Wat het doet |
|---|---------|--------------|
| 1 | `migrations/20261031000000_race_rooms.sql` | Race Rush-tabellen (bestond al) |
| 2 | `migrations/20261031010000_race_phaser.sql` | Finish-logica (bestond al) |
| 3 | `migrations/20261127000000_race_30_players.sql` | **Nieuw:** 30 spelers, heartbeats, eerlijke finish, opruimen van vastgelopen rooms |
| 4 | `migrations/20261127010000_accounts_progress.sql` | **Nieuw:** profielen, statistieken, highscores, badges, RLS |
| 5 | `migrations/20261210000000_keep_alive.sql` | **Nieuw:** `keep_alive()` voor de dagelijkse ping (zie onderaan) |

Heb je 1 en 2 al eerder uitgevoerd, dan voer je alleen 3 en 4 uit. Alle bestanden
kun je zonder risico opnieuw uitvoeren.

Met de CLI kan het ook: `supabase link --project-ref JOUW_REF` en daarna `supabase db push`.

## 2. Authentication-instellingen

**Authentication → Sign In / Providers**

- **Allow anonymous sign-ins: AAN.** Gasten kunnen dan online meedoen.
- **Email → Confirm email: UIT.** Spelers hebben geen e-mailadres. Is
  `SUPABASE_SERVICE_ROLE_KEY` ingesteld (stap 3), dan is dit niet strikt nodig,
  maar zet het voor de zekerheid toch uit.
- **Allow new users to sign up: AAN.**

**Authentication → Rate Limits** (belangrijk voor klassen)

Een hele klas zit meestal achter één IP-adres van de school. De standaardlimieten
zijn per IP:

| Instelling | Standaard | Advies |
|------------|-----------|--------|
| Rate limit for anonymous users (per uur) | 30 | **150** |
| Rate limit for sign ups and sign ins (per 5 min) | 30 | **150** |

Met de standaardwaarden krijgt de 31e leerling binnen dat tijdvak een foutmelding.

**Wachtwoorden**: Supabase slaat wachtwoorden op als bcrypt-hash, nooit als
platte tekst. De app vraagt minstens 6 tekens. Laat bij **Authentication →
Policies → Password requirements** de minimale lengte op 6 staan, of maak hem
lager. Een hogere waarde dan 6 laat registraties mislukken.

## 3. Environment variables

Zet deze in `.env.local` (lokaal) en in **Vercel → Project → Settings →
Environment Variables** (online):

```text
NEXT_PUBLIC_SUPABASE_URL=https://JOUW_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=eyJ...      # GEHEIM: alleen op de server
NEXT_PUBLIC_ACCOUNT_EMAIL_DOMAIN=spelers.cyberquest.app   # optioneel
```

- `SUPABASE_SERVICE_ROLE_KEY` vind je bij **Project Settings → API Keys → service_role**
  (of maak een **secret key** aan; die mag ook in `SUPABASE_SECRET_KEY`). Daarmee
  maakt de server accounts aan zonder e-mailbevestiging. Zet deze sleutel **nooit**
  in een bestand dat in git komt, en nooit in een variabele met `NEXT_PUBLIC_`.
- `NEXT_PUBLIC_ACCOUNT_EMAIL_DOMAIN` hoef je normaal niet in te stellen. Een
  gebruikersnaam `Nova` wordt intern `nova@spelers.cyberquest.app`. Dat adres krijgt
  nooit e-mail en de speler ziet het niet. **Verander dit niet meer zodra er accounts
  bestaan**, anders kunnen spelers niet meer inloggen.

Start de app daarna opnieuw (`pnpm dev`) of deploy opnieuw.

## 4. Controleren of alles werkt

Voer dit uit in de SQL Editor:

```sql
-- 1) Alle functies bestaan (verwacht: 16 rijen)
select proname from pg_proc
where pronamespace = 'public'::regnamespace and proname in (
  'create_race_room','join_race_room','get_race_room_state','start_race_room','submit_race_answer',
  'set_race_room_ready','reset_race_room','leave_race_room','close_race_room','kick_race_room_player',
  'advance_race_room','record_game_result','get_my_progress','update_my_avatar','import_guest_progress','level_for_xp');

-- 2) RLS staat aan op alle tabellen (verwacht: overal true)
select relname, relrowsecurity from pg_class
where relname in ('race_rooms','race_room_players','race_room_answers','profiles',
                  'game_stats','level_progress','game_events','achievements','game_catalog');

-- 3) Rooms kunnen 30 spelers aan (verwacht: 30)
select column_default from information_schema.columns
where table_name = 'race_rooms' and column_name = 'max_players';
```

Test daarna in de app:

1. Klik op **Inloggen / account maken → Nieuw account**, maak `test_speler` aan en
   controleer dat je profiel verschijnt.
2. In Supabase zie je onder **Authentication → Users** de gebruiker
   `test_speler@spelers.cyberquest.app`. Bij **Table Editor → profiles** staat een rij.
3. Speel één level en open **Mijn profiel**: de game staat bij "Highscores per game".
4. Log uit en weer in, ook in een ander browserprofiel: de voortgang is er nog.
5. Maak een room en join met een tweede browserprofiel.

## Wachtwoord vergeten (voor de leerkracht)

Spelers hebben geen e-mail, dus wachtwoordherstel via mail werkt niet. Je zet een
nieuw wachtwoord via de SQL Editor:

```sql
update auth.users
set encrypted_password = crypt('NieuwWachtwoord1', gen_salt('bf'))
where email = lower('GEBRUIKERSNAAM') || '@spelers.cyberquest.app';
```

## Hoe de multiplayer werkt (30 spelers)

- Elke speler vraagt één keer per seconde via `get_race_room_state` de stand op.
  Dat ene verzoek geeft room, alle spelers en de servertijd terug, en houdt een
  heartbeat bij. Is er niets veranderd, dan komt er een heel klein antwoord.
- Realtime wordt alleen gebruikt voor wijzigingen aan de room zelf (start, finish,
  sluiten). Spelerupdates en presence lopen niet meer via Realtime. Op het gratis
  plan zijn maximaal 100 Realtime-berichten per seconde toegestaan, en elk
  afgeleverd bericht telt mee. Met 30 spelers werd die grens eerder overschreden,
  waardoor verbindingen wegvielen.
- Alle scores worden in de database berekend. Een antwoord telt maximaal één keer
  per ronde. Spelers die in dezelfde ronde finishen, finishen allemaal.
- Een host die meer dan 3 minuten weg is, sluit de lobby automatisch. Rooms zonder
  activiteit worden na 30 minuten gesloten en na 2 dagen verwijderd.
- Wie de pagina ververst of even geen internet heeft, komt automatisch terug in
  dezelfde room. Er ontstaat nooit een dubbele speler.

## Database actief houden (gratis plan)

Supabase zet gratis projecten na ongeveer 7 dagen zonder activiteit op pauze. Dan
krijgen spelers "Geen verbinding met de server". De workflow
`.github/workflows/supabase-keep-alive.yml` roept daarom elke dag `keep_alive()` aan.

Eenmalig instellen:
1. Voer migratie 5 (`20261210000000_keep_alive.sql`) uit.
2. GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret**:
   - `SUPABASE_URL`: de Project URL (bijv. `https://abcd1234.supabase.co`)
   - `SUPABASE_ANON_KEY`: de anon/publishable key (dezelfde als in `.env.local`)
3. GitHub → **Actions → Supabase keep-alive → Run workflow** om te testen.

Let op: GitHub zet geplande workflows uit als er 60 dagen niets in de repo gebeurt.
Je krijgt dan een e-mail; klik op **Enable workflow** om hem weer aan te zetten.
Een project dat al gepauzeerd is, moet je eerst zelf herstellen in het dashboard.

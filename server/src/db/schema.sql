-- Accounts for the remote/hosted deployment (player desktop app + mobile
-- apps). Irrelevant to the plain local desktop GM app, which runs with
-- AUTH_ENABLED unset and never touches this table. role='gm' accounts see
-- everything; role='player' accounts are scoped to player_id's own
-- characters and campaigns (see routes/player.ts).
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'player', -- gm | player
  player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
  is_admin INTEGER NOT NULL DEFAULT 0, -- права админа: смена роли у чужих учёток; достаётся первому мастеру, см. services/auth.ts
  token_version INTEGER NOT NULL DEFAULT 0, -- инкремент при смене пароля/роли — старые JWT инвалидируются (audit P0 C-03)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS systems (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT DEFAULT '',
  folder_path TEXT,
  thumbnail_image_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT,
  imported_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  background_image_path TEXT,
  thumbnail_image_path TEXT,
  folder_path TEXT,
  calendar_era TEXT DEFAULT '',
  pinned_calendar_year INTEGER,
  pinned_calendar_month INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT,
  imported_at TEXT
);

-- In-world calendar definition for a setting: an ordered list of months
-- (each with its own day count) and an ordered list of weekday names.
CREATE TABLE IF NOT EXISTS setting_calendar_months (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  days INTEGER NOT NULL DEFAULT 30
);

CREATE TABLE IF NOT EXISTS setting_calendar_weekdays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'gm', -- gm | player
  system_id INTEGER REFERENCES systems(id),
  setting_id INTEGER REFERENCES settings(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active',
  type TEXT NOT NULL DEFAULT 'campaign', -- campaign | oneshot
  payment_type TEXT NOT NULL DEFAULT 'free', -- free | paid | negotiable
  payment_frequency TEXT NOT NULL DEFAULT 'per_session', -- per_session | per_month
  rate_split TEXT NOT NULL DEFAULT 'per_person', -- per_person | per_table
  session_rate REAL DEFAULT 0,
  currency TEXT DEFAULT 'RUB',
  background_image_path TEXT,
  thumbnail_image_path TEXT,
  -- Заглавное представление кампании (показ на второй экран до первого
  -- представления сцены): фон + слои в campaign_presentation_layers.
  cover_background_path TEXT,
  cover_transition TEXT NOT NULL DEFAULT 'cut', -- cut | fade | black
  cover_transition_ms INTEGER NOT NULL DEFAULT 600,
  cover_title TEXT NOT NULL DEFAULT '',
  cover_title_secs INTEGER NOT NULL DEFAULT 3,
  cover_fade_ms INTEGER NOT NULL DEFAULT 600,
  group_theme_litm TEXT, -- JSON LitMThemeCard, shared theme auto-copied into new character statblocks
  pinned_calendar_year INTEGER, -- year the campaign's in-world calendar opens to by default
  pinned_calendar_month INTEGER, -- month the campaign's in-world calendar opens to by default
  folder_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  notes TEXT DEFAULT '',
  folder_path TEXT,
  avatar_image_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE, -- NULL = standalone, not tied to any campaign
  system_id INTEGER REFERENCES systems(id) ON DELETE SET NULL, -- only meaningful when campaign_id IS NULL; campaign implies system otherwise
  character_name TEXT NOT NULL,
  backstory TEXT DEFAULT '',
  statblock TEXT DEFAULT '',
  current_situation TEXT DEFAULT '',
  personal_arc TEXT DEFAULT '',
  future_thoughts TEXT DEFAULT '',
  connections_notes TEXT DEFAULT '',
  avatar_image_path TEXT,
  thumbnail_image_path TEXT,
  character_uid TEXT, -- stable logical identity (portable import B2.1), NULL for pre-B2.1 rows; never the primary id
  folder_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

-- Optional device sync for SoyMan_1shot (phase D1.1): personal sync spaces,
-- no accounts. Servers learn spaces/devices/pairing tokens only — never
-- character data. Clients hold the raw tokens; only hashes are stored.
CREATE TABLE IF NOT EXISTS sync_spaces (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sync_devices (
  id TEXT PRIMARY KEY,
  sync_space_id TEXT NOT NULL REFERENCES sync_spaces(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS sync_pairings (
  token_hash TEXT PRIMARY KEY,
  sync_space_id TEXT NOT NULL REFERENCES sync_spaces(id) ON DELETE CASCADE,
  created_by_device_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS sync_characters (
  sync_space_id TEXT NOT NULL REFERENCES sync_spaces(id) ON DELETE CASCADE,
  character_uid TEXT NOT NULL,
  revision INTEGER NOT NULL,
  payload_json TEXT,
  deleted_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by_device_id TEXT,
  PRIMARY KEY (sync_space_id, character_uid)
);

CREATE TABLE IF NOT EXISTS sync_artifacts (
  sync_space_id TEXT NOT NULL REFERENCES sync_spaces(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (sync_space_id, hash)
);

-- Read-only character shares for the GM (phase D2.1): one active share per
-- (space, characterUid); token capability for exactly one snapshot.
CREATE TABLE IF NOT EXISTS character_shares (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  owner_sync_space_id TEXT NOT NULL REFERENCES sync_spaces(id) ON DELETE CASCADE,
  character_uid TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (owner_sync_space_id, character_uid)
);

CREATE TABLE IF NOT EXISTS campaign_roster (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active', -- active | left
  PRIMARY KEY (campaign_id, player_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'planned', -- planned | held | cancelled | rescheduled
  rescheduled_to_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  rescheduled_from_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  payment_override TEXT, -- NULL (inherit from campaign) | free | paid | negotiable
  stake_override REAL,
  idea_notes TEXT DEFAULT '',
  main_events TEXT DEFAULT '',
  main_events_visible INTEGER NOT NULL DEFAULT 0, -- shown to players via the sync API when true
  inworld_year INTEGER,
  inworld_month INTEGER, -- 1-based position into setting_calendar_months
  inworld_day INTEGER,
  inworld_year_end INTEGER,
  inworld_month_end INTEGER,
  inworld_day_end INTEGER,
  start_time TEXT, -- "HH:MM", optional real-world start time shown on the calendar
  folder_path TEXT,
  combat_active INTEGER NOT NULL DEFAULT 0,
  combat_turn_entry_id INTEGER REFERENCES initiative_entries(id) ON DELETE SET NULL,
  combat_round INTEGER NOT NULL DEFAULT 0,
  -- Идущий бой сессии (боевой режим, шаг 4): его лог и время.
  combat_battle_id INTEGER REFERENCES battles(id) ON DELETE SET NULL,
  battle_playlist_id INTEGER REFERENCES playlists(id) ON DELETE SET NULL,
  cheatsheet_data TEXT,
  -- Идёт ли сессия (гриллинг 2026-09-28, Q38): NULL — нет, 'live' — Мастер
  -- нажал «Начать», 'rehearsal' — тестовый прогон. Идёт одна на всё приложение.
  live_mode TEXT,
  -- Снимок вечера на старте тестового прогона (services/rehearsal.ts): им
  -- «Закончить прогон» возвращает всё как было. NULL — прогона нет.
  rehearsal_snapshot TEXT,
  -- Когда нажали «Начать» (UTC): таймер «За столом» на Пульте.
  live_started_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS session_attendance (
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  attended INTEGER NOT NULL DEFAULT 0,
  amount_paid REAL NOT NULL DEFAULT 0,
  -- Прощённое Мастером. Долг не хранится (считается как «ожидалось − оплачено
  -- − прощено»), но прощение из чисел не выводится — это решение, и без записи
  -- вычисление вернуло бы долг назад. В «заработано» не идёт.
  amount_forgiven REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, player_id)
);

CREATE TABLE IF NOT EXISTS resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT,
  name TEXT NOT NULL,
  type TEXT DEFAULT 'note',
  scope TEXT NOT NULL DEFAULT 'global', -- global | campaign | session | setting | system
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
  setting_id INTEGER REFERENCES settings(id) ON DELETE CASCADE,
  system_id INTEGER REFERENCES systems(id) ON DELETE SET NULL, -- for type = statblock_template
  template_kind TEXT, -- short | full, for type = statblock_template
  template_format TEXT NOT NULL DEFAULT 'text', -- text | litm_character | litm_challenge | dnd_character | dnd_creature, for type = statblock_template
  file_path TEXT,
  file_sha256 TEXT, -- checksum of an uploaded PDF for future note anchors
  link_url TEXT, -- for type = link (external URL/folder button)
  category TEXT, -- folder | pdf | image | audio | link | other, sub-grouping within type = link
  tags TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS pdf_notes (
  id TEXT PRIMARY KEY,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_number INTEGER,
  quote TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  anchors_json TEXT NOT NULL DEFAULT '[]',
  context_before TEXT NOT NULL DEFAULT '',
  context_after TEXT NOT NULL DEFAULT '',
  file_sha256 TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pdf_notes_resource_author ON pdf_notes(resource_id, author_user_id, page_number);

-- One generated, private Markdown Resource per PDF and author. Notes in
-- pdf_notes remain authoritative; file_path is a portable vault-relative copy.
CREATE TABLE IF NOT EXISTS pdf_note_documents (
  pdf_resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  markdown_resource_id INTEGER NOT NULL UNIQUE REFERENCES resources(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  PRIMARY KEY (pdf_resource_id, author_user_id)
);

CREATE TABLE IF NOT EXISTS pdf_reader_preferences (
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note_mode TEXT NOT NULL DEFAULT 'margins',
  notes_collapsed INTEGER NOT NULL DEFAULT 0,
  show_highlights INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (resource_id, user_id)
);

-- A PDF passage can be cited by an entity without creating a PDF note.
-- The entity's prose remains editable; this row preserves the original source.
CREATE TABLE IF NOT EXISTS pdf_entity_sources (
  id TEXT PRIMARY KEY,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  field_name TEXT NOT NULL,
  page_number INTEGER,
  quote TEXT NOT NULL DEFAULT '',
  file_sha256 TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pdf_entity_sources_target ON pdf_entity_sources(target_kind, target_id);
CREATE INDEX IF NOT EXISTS idx_pdf_entity_sources_resource ON pdf_entity_sources(resource_id);

-- Захват с сайтов расширением браузера (гриллинг 2026-11-05, Q1–Q24).
-- Ключ расширения: хранится только хэш, право — класть во Входящие.
CREATE TABLE IF NOT EXISTS web_capture_keys (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT,
  revoked_at TEXT
);
-- Одноразовый код привязки из настроек Мастера; живёт 10 минут.
CREATE TABLE IF NOT EXISTS web_capture_pairings (
  code_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
-- Входящие Мешка: фрагмент с сайта до разбора. client_id — номер, который
-- даёт расширение: повторная отправка из очереди не плодит копии.
CREATE TABLE IF NOT EXISTS web_inbox (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'text',
  url TEXT NOT NULL,
  page_title TEXT NOT NULL DEFAULT '',
  heading TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  captured_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Источник сущности со страницы сайта — как pdf_entity_sources, но вместо
-- PDF-ресурса адрес и заголовок страницы. Описание правится свободно, цитата
-- остаётся такой, какой была взята.
CREATE TABLE IF NOT EXISTS web_entity_sources (
  id TEXT PRIMARY KEY,
  target_kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  field_name TEXT NOT NULL,
  url TEXT NOT NULL,
  page_title TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  captured_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_web_entity_sources_target ON web_entity_sources(target_kind, target_id);

-- Верстак: единственный сохраняемый черновик печати (гриллинг 2026-11-11,
-- В1–В18; .scratch/web-sources/extension-decisions.md). Блоки идут потоком в
-- порядке position; листы раскладывает клиент. Карточка — ссылка на запись
-- компендиума без внешнего ключа: удалённая запись показывается «Запись
-- удалена», а не пропадает молча (В8). revision — защита правки текста от
-- второго окна (В12). client_id — повтор отправки из расширения не добавляет
-- фрагмент дважды.
CREATE TABLE IF NOT EXISTS workbench_blocks (
  id TEXT PRIMARY KEY,
  position REAL NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fragment', 'card', 'text', 'page_break')),
  width TEXT NOT NULL DEFAULT 'full' CHECK (width IN ('full', 'half')),
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  url TEXT,
  page_title TEXT,
  captured_at TEXT,
  show_source INTEGER NOT NULL DEFAULT 0,
  entry_id INTEGER,
  card_mode TEXT,
  client_id TEXT UNIQUE,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Named, manually-ordered collections of audio resources. A session can
-- either own playlists directly or attach a setting's playlist via
-- generic_links (section='attached_playlist') to reuse it without copying.
-- Прежние списки сохраняются вместе с составом и ссылками.
CREATE TABLE IF NOT EXISTS playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  scope TEXT NOT NULL, -- battle, session, setting
  session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
  setting_id INTEGER REFERENCES settings(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS playlist_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  custom_name TEXT, -- overrides the resource's own name, just within this playlist
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Размер файла на момент последней удачной привязки. Нужен ровно одному
-- механизму: когда файлы переехали и путь указывают заново, совпадение
-- размера отличает «это тот самый файл» от «просто одноимённый файл из
-- чужой библиотеки». Хранится отдельной таблицей, а не колонкой на
-- resources: это кэш файловой системы, а не свойство ресурса.
CREATE TABLE IF NOT EXISTS resource_file_sizes (
  resource_id INTEGER PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
  size_bytes INTEGER NOT NULL
);

-- Пульт звука. Набор — это то, из чего собран пульт для одного места: какие
-- кнопки лежат в каналах Бэкграунда, Эмбиента, Погоды и Стингеров. Треки
-- Бэкграунда лежат в самом наборе (sound_set_items с role = 'background'), а
-- не отдельным плейлистом: заготавливать список заранее, чтобы потом
-- подцепить его к набору, — лишний шаг там, где список нужен ровно один раз.
-- Исключение — боевая тема: она переиспользуется по всей кампании, поэтому
-- осталась плейлистом. Набор глобальный; setting_id/campaign_id — только
-- ярлык, по которому список поднимает подходящее наверх, а не владение.
CREATE TABLE IF NOT EXISTS sound_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT,
  name TEXT NOT NULL,
  setting_id INTEGER REFERENCES settings(id) ON DELETE SET NULL,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  battle_playlist_id INTEGER REFERENCES playlists(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Кнопка канала внутри набора. Роль дублирует resources.audio_role
-- намеренно: набор может показать звук в своём канале и тогда, когда роль у
-- ресурса потом поменяли, — иначе набор молча терял бы кнопку.
CREATE TABLE IF NOT EXISTS sound_set_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  set_id INTEGER NOT NULL REFERENCES sound_sets(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  role TEXT NOT NULL, -- ambient | weather | stinger
  position INTEGER NOT NULL DEFAULT 0,
  -- Запускается при включении набора. Только у ambient: Бэкграунд стартует
  -- плейлистом набора, а Погода и Стингеры при включении не трогаются.
  is_start INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sound_set_items_set ON sound_set_items(set_id, role, position);

CREATE TABLE IF NOT EXISTS statblocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL, -- character | being
  owner_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'full', -- short | full
  format TEXT NOT NULL DEFAULT 'text', -- text | litm_character | litm_challenge | dnd_character | dnd_creature
  content TEXT DEFAULT '', -- plain text, or JSON when format != 'text'
  note TEXT DEFAULT '',
  theme TEXT, -- statblock visual theme (see statblock themes), NULL = default "Гравюра" (theme-color)
  density TEXT, -- 'comfortable' | 'compact', NULL = comfortable
  avatar_image_path TEXT,
  creation_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS character_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  section TEXT NOT NULL, -- backstory | personal_arc | current_situation | future_thoughts | inventory
  title TEXT DEFAULT '',
  content TEXT DEFAULT '',
  image_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS location_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL REFERENCES setting_locations(id) ON DELETE CASCADE,
  title TEXT DEFAULT '',
  content TEXT DEFAULT '',
  visible_to_players INTEGER NOT NULL DEFAULT 0, -- explicit GM reveal, shown via the player sync API
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS campaign_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  category TEXT NOT NULL, -- notes | quotes | tasks (secrets переехали в story_secrets)
  title TEXT DEFAULT '',
  content TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'none', -- none | done | failed (tasks); none | done (secrets: unrevealed | revealed)
  priority INTEGER NOT NULL DEFAULT 0, -- tasks only
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS setting_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  category TEXT NOT NULL, -- notes | internet_ideas
  title TEXT DEFAULT '',
  content TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS being_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  being_a_id INTEGER NOT NULL REFERENCES setting_beings(id) ON DELETE CASCADE,
  being_b_id INTEGER NOT NULL REFERENCES setting_beings(id) ON DELETE CASCADE,
  relation_type TEXT DEFAULT '',
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Superseded being_relations: directional (from feels `tone` about to, not
-- necessarily reciprocated) and polymorphic (being/character/community in
-- either slot, not just being<->being), so a player character or a faction
-- can carry a described opinion of anyone else too. No FK on from_id/to_id
-- since the referenced table depends on from_type/to_type (same tradeoff as
-- generic_links).
CREATE TABLE IF NOT EXISTS entity_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_type TEXT NOT NULL, -- being | character | community
  from_id INTEGER NOT NULL,
  to_type TEXT NOT NULL,
  to_id INTEGER NOT NULL,
  tone TEXT NOT NULL DEFAULT 'neutral', -- positive | negative | neutral | mixed
  label TEXT NOT NULL DEFAULT '', -- short user-written name, e.g. "любит", "ненавидит"
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_entity_relations_from ON entity_relations(from_type, from_id);
CREATE INDEX IF NOT EXISTS idx_entity_relations_to ON entity_relations(to_type, to_id);

-- Сворачиваемые разделы мастерения (один набор на каждую категорию).
-- Плашка — инверсия (surface/on-surface) как res-group__band; сворачиваемость —
-- нативный <details>, состояние open — в localStorage по id секции (как у
-- групп бестиария и плиток кампании). Без секции — «Без раздела» хвост.
CREATE TABLE IF NOT EXISTS mastering_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL, -- prep | live | knowledge
  name TEXT NOT NULL,
  system_id INTEGER REFERENCES systems(id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mastering_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL, -- prep | live | knowledge
  section_id INTEGER REFERENCES mastering_sections(id) ON DELETE SET NULL,
  system_id INTEGER REFERENCES systems(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content TEXT DEFAULT '',
  cover_image TEXT, -- null: из статьи, '': без картинки, иначе URL/soyman:resource
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

-- Личные заметки читателя: привязка к тексту, независимая от ширины окна.
CREATE TABLE IF NOT EXISTS mastering_annotations (
  id TEXT PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES mastering_notes(id) ON DELETE CASCADE,
  author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quote TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  anchor_json TEXT,
  context_before TEXT NOT NULL DEFAULT '',
  context_after TEXT NOT NULL DEFAULT '',
  content_sha256 TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mastering_annotations_author ON mastering_annotations(book_id, author_user_id);

CREATE TABLE IF NOT EXISTS preproduction (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL UNIQUE REFERENCES campaigns(id) ON DELETE CASCADE,
  adventure_challenge TEXT DEFAULT '',
  gameplay_styles TEXT DEFAULT '',
  background TEXT DEFAULT '',
  adventure_stakes_hooks TEXT DEFAULT '',
  threads_clues_lore TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS setting_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES setting_locations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- Синонимы имени (JSON-массив) и имя в оригинале: разные переводы одной
  -- книги зовут сущность по-разному, сходится это по оригиналу.
  aliases TEXT NOT NULL DEFAULT '[]',
  name_original TEXT NOT NULL DEFAULT '',
  kind TEXT DEFAULT '',
  -- Вес поведения: location — самостоятельное место, sector — контейнер
  -- (район/этаж/крыло), spot — точка внутри родителя (комната). Свободный
  -- kind остаётся вывеской, role определяет поведение. Подписи меняются
  -- без миграции (словарь), стабильны только id 'location|sector|spot'.
  role TEXT NOT NULL DEFAULT 'location',
  -- Backlink копии «сделать локацией» (план «Зоны», этап 8): точка остаётся
  -- точкой, рядом рождается локация с origin на неё. Хронология мира —
  -- позже, колонка уже собирается.
  origin_location_id INTEGER REFERENCES setting_locations(id) ON DELETE SET NULL,
  description TEXT DEFAULT '',
  -- Игроцкий текст (Кабинет игрока, 2026-09-12): что Мастер рассказывает
  -- игрокам (слух), отдельно от того, что там на самом деле. Один на все
  -- кампании, урезанием мастерского текста не заменяется.
  player_text TEXT NOT NULL DEFAULT '',
  folder_path TEXT,
  avatar_image_path TEXT,
  thumbnail_image_path TEXT,
  map_image_path TEXT,
  map_max_zoom REAL,
  map_start_zoom REAL,
  map_goto_zoom REAL,
  map_labels_always INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT,
  tags TEXT NOT NULL DEFAULT ''
);

-- Наполнение локации/точки (план «Зоны локаций», этап 6): лёгкие строки
-- «что внутри» — секрет, лут, ловушка, особенность. Без файлов, связей и
-- uid: ездят внутри родителя, отдельным модулем не переносятся. Дерево =
-- где, наполнение = что.
CREATE TABLE IF NOT EXISTS location_content (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL REFERENCES setting_locations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'feature',
  text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Выходы между местами (решения 2026-09-11, §4): «куда отсюда можно пойти».
-- Одна запись на путь, видна с обоих концов; one_way — только со стороны
-- from. Конец в архиве — выход скрыт, но не удалён; удаление места уносит
-- выход каскадом. Оба конца в одном сеттинге — проверяет маршрут.
CREATE TABLE IF NOT EXISTS location_exits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_location_id INTEGER NOT NULL REFERENCES setting_locations(id) ON DELETE CASCADE,
  to_location_id INTEGER NOT NULL REFERENCES setting_locations(id) ON DELETE CASCADE,
  how TEXT NOT NULL DEFAULT '', -- «дорога», «тайный ход»: свободный текст с подсказками
  travel_time TEXT NOT NULL DEFAULT '', -- «полдня»: строка, не число
  one_way INTEGER NOT NULL DEFAULT 0,
  secret INTEGER NOT NULL DEFAULT 0, -- заранее, под будущий показ игрокам
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_location_exits_from ON location_exits(from_location_id);
CREATE INDEX IF NOT EXISTS idx_location_exits_to ON location_exits(to_location_id);

-- Где партия кампании (решения 2026-09-11, §3): ручная отметка «Мы здесь».
-- Одна строка на кампанию. Место из запущенной сцены здесь не хранится — оно
-- считается из session_scenes; отметка действует, пока после её set_at не
-- запустили сцену. set_at с долями секунды: запуск пишет секунды, и отметка,
-- поставленная в ту же секунду после запуска, должна его перебить.
CREATE TABLE IF NOT EXISTS campaign_party_place (
  campaign_id INTEGER PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES setting_locations(id) ON DELETE CASCADE,
  session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  set_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);

-- Pins placed on a location's map image, linking to any entity (usually a
-- child location, but any type from the search panel can be dropped here).
CREATE TABLE IF NOT EXISTS location_pins (  id INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id INTEGER NOT NULL REFERENCES setting_locations(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  x REAL NOT NULL, -- percentage 0-100, left offset
  y REAL NOT NULL, -- percentage 0-100, top offset
  color TEXT, -- NULL = default accent color
  size REAL, -- pin dot diameter in px, NULL = default
  border_color TEXT, -- NULL = default border
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS setting_beings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- Синонимы имени (JSON-массив) и имя в оригинале: разные переводы одной
  -- книги зовут сущность по-разному, сходится это по оригиналу.
  aliases TEXT NOT NULL DEFAULT '[]',
  name_original TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'bestiary', -- bestiary | key_figure | influential | notable
  location_id INTEGER REFERENCES setting_locations(id) ON DELETE SET NULL,
  base_monster_id INTEGER REFERENCES compendium_entries(id) ON DELETE SET NULL, -- template this personality was cloned from, if any
  statblock_short TEXT DEFAULT '',
  statblock_full TEXT DEFAULT '',
  -- Карточка существа: роль в бою (JSON-массив, не больше двух), тактика
  -- (JSON-массив коротких строк) и секрет. Проза карточки — description ниже.
  combat_roles TEXT NOT NULL DEFAULT '[]',
  tactics TEXT NOT NULL DEFAULT '[]',
  secret TEXT NOT NULL DEFAULT '',
  history TEXT DEFAULT '',
  behavior TEXT DEFAULT '',
  -- Игроцкий текст (Кабинет игрока, 2026-09-12): см. setting_locations.
  player_text TEXT NOT NULL DEFAULT '',
  avatar_image_path TEXT,
  thumbnail_image_path TEXT, -- wide crop shown in the Население list, independent of the square avatar
  folder_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS setting_communities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES setting_communities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- Синонимы имени (JSON-массив) и имя в оригинале: разные переводы одной
  -- книги зовут сущность по-разному, сходится это по оригиналу.
  aliases TEXT NOT NULL DEFAULT '[]',
  name_original TEXT NOT NULL DEFAULT '',
  description TEXT DEFAULT '',
  history TEXT DEFAULT '',
  current_situation TEXT DEFAULT '',
  features TEXT DEFAULT '',
  goals TEXT DEFAULT '',
  -- Игроцкий текст (Кабинет игрока, 2026-09-12): см. setting_locations.
  player_text TEXT NOT NULL DEFAULT '',
  folder_path TEXT,
  avatar_image_path TEXT,
  thumbnail_image_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

-- Multi-article notes for a community (history/situation/features/goals),
-- mirroring character_chapters / location_chapters.
CREATE TABLE IF NOT EXISTS community_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  community_id INTEGER NOT NULL REFERENCES setting_communities(id) ON DELETE CASCADE,
  section TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS being_communities (
  being_id INTEGER NOT NULL REFERENCES setting_beings(id) ON DELETE CASCADE,
  community_id INTEGER NOT NULL REFERENCES setting_communities(id) ON DELETE CASCADE,
  PRIMARY KEY (being_id, community_id)
);

CREATE TABLE IF NOT EXISTS being_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  being_id INTEGER NOT NULL REFERENCES setting_beings(id) ON DELETE CASCADE,
  session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Multi-article notes for a being's История/Поведение/Текущая ситуация,
-- mirroring community_chapters. Текущая ситуация additionally uses
-- campaign_id/important; the other two sections leave them at their defaults.
CREATE TABLE IF NOT EXISTS being_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  being_id INTEGER NOT NULL REFERENCES setting_beings(id) ON DELETE CASCADE,
  section TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  important INTEGER NOT NULL DEFAULT 0,
  visible_to_players INTEGER NOT NULL DEFAULT 0, -- explicit GM reveal, shown via the player sync API
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- Синонимы имени (JSON-массив) и имя в оригинале: разные переводы одной
  -- книги зовут сущность по-разному, сходится это по оригиналу.
  aliases TEXT NOT NULL DEFAULT '[]',
  name_original TEXT NOT NULL DEFAULT '',
  short_name TEXT,
  description TEXT DEFAULT '',
  owner TEXT DEFAULT '',
  power TEXT DEFAULT '',
  history TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  item_class TEXT, -- magic_item | equipment
  item_type TEXT,
  rarity TEXT,
  requires_attunement INTEGER NOT NULL DEFAULT 0,
  -- Где лежит и у кого на руках: ссылками на сущности. Текстовый owner выше
  -- остаётся для записей, которым не соответствует ни одна сущность.
  location_id INTEGER REFERENCES setting_locations(id) ON DELETE SET NULL,
  owner_type TEXT, -- being | community
  owner_id INTEGER,
  avatar_image_path TEXT,
  file_path TEXT,
  folder_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);

-- "Приключения": prepared story content owned by a setting. An arc is one
-- adventure / storyline / chapter of an imported book (nested via parent_id,
-- so "Синий Переулок → Глава 2" works), holding an ordered list of scenes.
CREATE TABLE IF NOT EXISTS story_arcs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES story_arcs(id) ON DELETE CASCADE,
  -- Copy-on-write campaign layer, exactly as story_scenes has it below: a row
  -- with campaign_id set and source_arc_id pointing at the setting's original
  -- is that campaign's own version of the adventure's (or chapter's) texts.
  -- Cloning an arc never clones its children: a chapter gets its own copy only
  -- when that chapter is edited.
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  source_arc_id INTEGER REFERENCES story_arcs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'adventure', -- adventure | chapter
  description TEXT NOT NULL DEFAULT '',   -- синопсис
  hook TEXT NOT NULL DEFAULT '',          -- завязка: как партия сюда попадает
  recommended_level TEXT NOT NULL DEFAULT '',
  player_count TEXT NOT NULL DEFAULT '',
  duration TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',        -- книга/автор/страницы, заполняет импортёр
  tags TEXT NOT NULL DEFAULT '',
  thumbnail_image_path TEXT,
  -- Узел карты кампании (шаг 8 узлового дизайна): роль приключения для правила
  -- трёх — start/proactive улик не ждут; тупика на этом уровне нет.
  node_role TEXT NOT NULL DEFAULT 'normal', -- normal | start | finale | proactive
  node_trigger TEXT NOT NULL DEFAULT '', -- «когда приходит само», только у proactive
  -- Each setting gets exactly one auto-created "Сцены вне приключений"
  -- bucket, so a scene never has to live outside an adventure. It can't be
  -- renamed or archived.
  is_default INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_story_arcs_setting ON story_arcs(setting_id);

-- Какие приключения сеттинга входят в эту кампанию. Без этой связи кампания
-- видела все приключения сеттинга сразу, и сеттинг с тремя импортированными
-- книгами превращал разделы кампании в свалку из чужих глав. Автоматическое
-- «Сцены вне приключений» сюда не попадает: оно есть у кампании всегда.
CREATE TABLE IF NOT EXISTS campaign_adventures (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  arc_id INTEGER NOT NULL REFERENCES story_arcs(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, arc_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_adventures_arc ON campaign_adventures(arc_id);

-- A scene is the unit the GM actually runs. Two rows can describe the same
-- scene: the setting's original (campaign_id IS NULL, source_scene_id IS
-- NULL) and a campaign's copy-on-write override (campaign_id set,
-- source_scene_id pointing at the original). A campaign's list is built by
-- taking the setting's scenes and swapping in any override that exists; the
-- copy is only created on the first edit made inside that campaign, and
-- deleting it restores the original. A row with campaign_id set and
-- source_scene_id NULL is a scene invented inside that campaign, which never
-- appears in the setting.
--
-- Полка заготовок («Заготовки») живёт этими же строками, двумя колонками:
--
--   in_library = 1        — сцена лежит на полке и предлагается к вставке.
--                           Ставится галочкой на ЛЮБОЙ сцене, в том числе
--                           стоящей внутри приключения: переиспользуемость
--                           обнаруживается задним числом.
--   library_scene_id      — эта строка есть ВСТАВКА такой заготовки. У неё
--                           своё место в приключении и свой порядок, но нет
--                           своих текстов: пока не тронули, показывается
--                           содержимое заготовки. Первая правка копирует
--                           содержимое внутрь и обнуляет колонку.
--
-- Почему это НЕ source_scene_id, хотя механика «отвязки при первой правке»
-- та же: связи разного направления. Переопределение кампании — копия вперёд
-- (у копии есть свои тексты, оригинал цел, показ подменяет одно другим).
-- Вставка — чтение назад (у строки текстов нет, она смотрит в заготовку).
-- Одна колонка на две разные связи означала бы, что копия кампании,
-- сделанная поверх вставки, неотличима от самой вставки.
--
-- setting_id необязателен НАМЕРЕННО: у заготовки сеттинг — это метка «где
-- написана», а не владелец (тот же уговор, что у sound_sets). Удаление
-- сеттинга уносит его обычные сцены каскадом, а заготовки остаются с пустой
-- меткой — иначе удаление старого сеттинга снесло бы каскадом ещё и вставки
-- в ЧУЖИХ приключениях. Обнуление делает маршрут удаления сеттинга; у
-- обычных сцен каскад работает как работал.
CREATE TABLE IF NOT EXISTS story_scenes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER REFERENCES settings(id) ON DELETE CASCADE,
  arc_id INTEGER REFERENCES story_arcs(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  source_scene_id INTEGER REFERENCES story_scenes(id) ON DELETE CASCADE,
  -- Каскад здесь — подстраховка, а не поведение: удаление заготовки сначала
  -- материализует свои вставки (маршрут DELETE /story/scenes/:id), и до
  -- каскада доходить не должно.
  library_scene_id INTEGER REFERENCES story_scenes(id) ON DELETE CASCADE,
  in_library INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'scene', -- scene | encounter | branch | ending
  -- Узел по Александрийцу (гриллинг 2026-09-28). Две оси вместо `kind`:
  -- тип — что это в мире, роль — как узел считает правило трёх улик.
  -- `kind` остаётся, пока холст не перейдёт на них (шаг 3).
  node_type TEXT, -- NULL | place | person | organization | event | activity
  node_role TEXT NOT NULL DEFAULT 'normal', -- normal | start | dead_end | finale | proactive
  node_trigger TEXT NOT NULL DEFAULT '', -- «когда приходит сам», только у proactive
  -- «О ком / о чём» — одна сущность мира (Q26). Полиморфная ссылка, без FK:
  -- удалённая сущность показывается пустым полем, а не роняет сцену.
  subject_type TEXT,
  subject_id INTEGER,
  summary TEXT NOT NULL DEFAULT '',        -- краткое описание для мастера
  read_aloud TEXT NOT NULL DEFAULT '',     -- текст для зачитывания игрокам
  whats_happening TEXT NOT NULL DEFAULT '',
  entry_condition TEXT NOT NULL DEFAULT '',
  outcomes TEXT NOT NULL DEFAULT '',
  hidden_from_players INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  -- Представление сцены (показ на второй экран): фон + слои в
  -- scene_presentation_layers, входной транзишен + титр. Наследуются
  -- заготовкой — см. INHERITED_SCENE_FIELDS в story/library.ts.
  presentation_background_path TEXT,
  presentation_transition TEXT NOT NULL DEFAULT 'cut', -- cut | fade | black
  presentation_transition_ms INTEGER NOT NULL DEFAULT 600,
  presentation_title TEXT NOT NULL DEFAULT '',
  presentation_title_secs INTEGER NOT NULL DEFAULT 3,
  presentation_fade_ms INTEGER NOT NULL DEFAULT 600,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_story_scenes_arc ON story_scenes(arc_id);
CREATE INDEX IF NOT EXISTS idx_story_scenes_campaign ON story_scenes(campaign_id, source_scene_id);
-- Индекса по library_scene_id здесь НЕТ намеренно, хотя он нужен: «покажи все
-- вставки этой заготовки» — запрос удаления и отвязки, а ведущая колонка
-- индекса выше campaign_id. Этот файл выполняется ДО миграций, и на базе,
-- заведённой раньше колонки, CREATE INDEX по ней падает — CREATE TABLE IF NOT
-- EXISTS старую таблицу не трогает. Индекс создаётся в db.ts, рядом с
-- пересборкой таблицы, где колонка уже точно есть.

-- Ability/skill checks a scene calls for. `difficulty` is deliberately free
-- text ("DC 14", "Сложность 2", a PbtA move name) so non-d20 systems fit
-- without a schema change.
CREATE TABLE IF NOT EXISTS story_scene_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scene_id INTEGER NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
  what TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL DEFAULT '',
  on_success TEXT NOT NULL DEFAULT '',
  on_failure TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_story_scene_checks_scene ON story_scene_checks(scene_id);

-- Loot/rewards available in a scene. artifact_id optionally ties a line to a
-- real entry in the setting's Сокровищница; plain text works without one.
-- Exactly one of scene_id / arc_id is set: loot found in a scene, or a
-- reward granted for the adventure as a whole.
CREATE TABLE IF NOT EXISTS story_scene_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scene_id INTEGER REFERENCES story_scenes(id) ON DELETE CASCADE,
  arc_id INTEGER REFERENCES story_arcs(id) ON DELETE CASCADE,
  what TEXT NOT NULL DEFAULT '',
  where_found TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  artifact_id INTEGER REFERENCES artifacts(id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_story_scene_rewards_scene ON story_scene_rewards(scene_id);
CREATE INDEX IF NOT EXISTS idx_story_scene_rewards_arc ON story_scene_rewards(arc_id);

-- Заглушки тихих подсказок холста (блок G1): «это не оно».
--
-- Подсказка «упомянут, но не в составе» ищет имена сущностей сеттинга по
-- текстам сцены. На общих словах — «Стража», «Река» — она находит оборот
-- речи, а не сообщество, и без заглушки такой чип горел бы вечно: несгораемый
-- остаток в счётчике обесценил бы счётчик целиком, а с ним и всю ветку
-- доводки импорта.
--
-- Гасится ТОЧЕЧНО, пара сцена+сущность, а не проверка на сцене целиком:
-- заглушив сцену из-за «Стражи», Мастер перестал бы видеть в ней и настоящие
-- пропуски.
--
-- scene_id — всегда ОРИГИНАЛ сеттинга, а не копия кампании: оборот речи
-- одинаков во всех кампаниях, и глушить его по разу на кампанию — издевательство.
-- Копия со своим текстом, которого в оригинале нет, глушится сама на себя.
--
-- FK на сущность нет по той же причине, что у generic_links: тип полиморфный.
-- Осиротевшая запись после удаления сущности никому не мешает — подсказка про
-- неё всё равно больше не появится.
CREATE TABLE IF NOT EXISTS scene_hint_dismissals (
  scene_id INTEGER NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (scene_id, entity_type, entity_id)
);

-- Заглушка на сущность ЦЕЛИКОМ, в пределах сеттинга (находка Н13).
--
-- Точечной заглушки выше не хватило, и это выяснилось замером, а не
-- рассуждением: на холсте «Глубоководье: Ограбить Дракона» 47 из 143
-- упоминаний — слово «Вотердип», город, в котором идёт всё приключение. Оно
-- есть почти в каждой сцене и в состав не встанет никогда, а точечная заглушка
-- требовала бы 47 нажатий на одно название.
--
-- Охват — СЕТТИНГ, а не доска (решение владельца 2026-08-27): город
-- принадлежит сеттингу, и если его имя оборот речи в одном приключении, то и в
-- остальных семи тоже. Цена решения: заглушив «Занатара», Мастер не увидит
-- настоящий пропуск в соседнем приключении — поэтому заглушка обязана
-- сниматься, см. «Полотно ▾ → Заглушённые подсказки».
--
-- Отдельной таблицей, а не `scene_id IS NULL` в таблице выше: там `scene_id`
-- входит в первичный ключ, и NULL в ключе SQLite не считает совпадением —
-- одну и ту же сущность можно было бы заглушить дважды.
CREATE TABLE IF NOT EXISTS setting_hint_mutes (
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (setting_id, entity_type, entity_id)
);

-- "Вехи" — ordered story checkpoints of an adventure, optionally tied to the
-- scene that delivers them. Defined once in the setting; whether a campaign
-- has reached one lives in campaign_milestone_state, same split as scenes and
-- their progress.
-- arc_id и campaign_id оба необязательные: веха приключения принадлежит
-- сеттингу (arc_id, campaign_id NULL), а собственная веха кампании несёт
-- campaign_id и может быть либо свободной, либо доложенной в чужое
-- импортированное приключение — тогда у неё заполнены оба.
CREATE TABLE IF NOT EXISTS story_milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  arc_id INTEGER REFERENCES story_arcs(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  scene_id INTEGER REFERENCES story_scenes(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_story_milestones_arc ON story_milestones(arc_id);

CREATE TABLE IF NOT EXISTS adventure_dependencies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER REFERENCES settings(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  source_id INTEGER REFERENCES adventure_dependencies(id) ON DELETE SET NULL,
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  CHECK (setting_id IS NOT NULL OR campaign_id IS NOT NULL),
  UNIQUE(campaign_id,source_id)
);
CREATE INDEX IF NOT EXISTS adventure_dep_scope ON adventure_dependencies(campaign_id,setting_id);

CREATE TABLE IF NOT EXISTS canvas_workspaces (
  scope TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  document TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pult_state (
  session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  document TEXT NOT NULL DEFAULT '{}',
  paused_at INTEGER,
  suspended INTEGER NOT NULL DEFAULT 0,
  paused_ms INTEGER NOT NULL DEFAULT 0,
  ended_at INTEGER
);
CREATE TABLE IF NOT EXISTS pult_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  visit TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS pult_events_session ON pult_events(session_id,id);
CREATE TABLE IF NOT EXISTS pult_settings (
  owner INTEGER NOT NULL,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  device TEXT NOT NULL,
  revision INTEGER NOT NULL,
  document TEXT NOT NULL,
  PRIMARY KEY(owner,campaign_id,device)
);

CREATE TABLE IF NOT EXISTS canvas_session_plans (
  session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  scenes TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS relation_layers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  relation_id INTEGER REFERENCES entity_relations(id) ON DELETE CASCADE,
  source_key TEXT,
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  document TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS relation_layer_source ON relation_layers(COALESCE(campaign_id, 0), source_key);
CREATE INDEX IF NOT EXISTS relation_layer_from ON relation_layers(from_key, campaign_id);
CREATE INDEX IF NOT EXISTS relation_layer_to ON relation_layers(to_key, campaign_id);

CREATE TABLE IF NOT EXISTS campaign_world_board (
  campaign_id INTEGER PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  document TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaign_party (
  campaign_id INTEGER PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  document TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaign_story_lines (
  campaign_id INTEGER PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  document TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaign_milestone_state (
  marked_session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  milestone_id INTEGER NOT NULL REFERENCES story_milestones(id) ON DELETE CASCADE,
  achieved INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, milestone_id)
);

-- "Тайны и зацепки" of an adventure — the threads/clues/secrets block books
-- usually carry. Reveal state is per campaign, like milestones above.
-- arc_id/campaign_id — как у вех выше. Собственные тайны кампании раньше
-- жили в campaign_entries категории secrets, отдельной моделью без вида и без
-- привязки к приключению; db.ts переносит их сюда разово.
CREATE TABLE IF NOT EXISTS story_secrets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  arc_id INTEGER REFERENCES story_arcs(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'secret', -- secret | clue | thread
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_story_secrets_arc ON story_secrets(arc_id);

CREATE TABLE IF NOT EXISTS campaign_secret_state (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  secret_id INTEGER NOT NULL REFERENCES story_secrets(id) ON DELETE CASCADE,
  revealed INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  -- В какой сессии раскрыли. Вычислять по updated_at нельзя: Мастер отмечает
  -- тайны и на следующий день, разбирая записи, и после двух сессий за
  -- выходные — время правки уведёт их не в тот вечер. У раскрытых до
  -- появления колонки она пустая, так и показываем: «раскрыто раньше».
  revealed_session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, secret_id)
);

-- Directed "what can follow what" edges, with the condition as the label
-- ("если убедили стражника"). Drawn as arrows by the future node editor and
-- listed as "Дальше:" in the current UI.
CREATE TABLE IF NOT EXISTS story_scene_transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_scene_id INTEGER NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
  to_scene_id INTEGER NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE(from_scene_id, to_scene_id, label)
);

-- Улика: «в этом узле находят X, и оно ведёт туда-то» (гриллинг 2026-09-28).
-- Стрелка узлового холста. Переход (story_scene_transitions) остаётся —
-- это «проход», надёжная связь; улика — хрупкая, и для неё правило трёх.
--
-- scene_id — где находят; NULL — лоток неразмещённых (Q9), тогда улика
-- держится за приключение через arc_id. Сцена удалена — её улики уходят
-- с ней (каскад), а ведущие в неё остаются и показываются «в никуда».
-- arc_id — приключение сцены на момент записи; NULL только у улик сцены на
-- полке заготовок (у неё нет приключения).
--
-- target — вывод, к которому ведёт улика: вывод об узле ('scene', id
-- оригинала сеттинга — как to_scene_id у переходов) или понятийный ('secret').
-- Без FK намеренно: цель удаляют, улика остаётся с пустой целью.
--
-- source_clue_id — копия, сделанная при первой правке сцены в кампании,
-- помнит исходную улику: отметка «найдено» висит на исходной и переживает
-- копирование (см. campaign_clue_state).
CREATE TABLE IF NOT EXISTS story_clues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  arc_id INTEGER REFERENCES story_arcs(id) ON DELETE CASCADE,
  scene_id INTEGER REFERENCES story_scenes(id) ON DELETE CASCADE,
  source_clue_id INTEGER REFERENCES story_clues(id) ON DELETE SET NULL,
  text TEXT NOT NULL DEFAULT '',
  how TEXT NOT NULL DEFAULT '',
  target_type TEXT, -- NULL | scene | secret | adventure (оригинал приключения, улика кампании)
  target_id INTEGER,
  position INTEGER NOT NULL DEFAULT 0,
  -- 1 — предложена нейросетью («Предложить улики»), ждёт решения Мастера.
  proposed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_story_clues_arc ON story_clues(arc_id);
CREATE INDEX IF NOT EXISTS idx_story_clues_scene ON story_clues(scene_id);
CREATE INDEX IF NOT EXISTS idx_story_clues_target ON story_clues(target_type, target_id);

-- «Найдено» — своё в каждой кампании и только для Мастера (Q15, Q17).
-- clue_id — исходная улика (source_clue_id ?? id), не копия кампании.
CREATE TABLE IF NOT EXISTS campaign_clue_state (
  marked_session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  clue_id INTEGER NOT NULL REFERENCES story_clues(id) ON DELETE CASCADE,
  found INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, clue_id)
);
CREATE INDEX IF NOT EXISTS idx_story_scene_transitions_from ON story_scene_transitions(from_scene_id);

-- Слои представления сцены (показ на второй экран): картинки поверх фона,
-- геометрия в % от кадра 16:9. Байты делят с копиями через дедуп vault —
-- DELETE строки файл не удаляет.
CREATE TABLE IF NOT EXISTS scene_presentation_layers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scene_id INTEGER NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  image_path TEXT NOT NULL DEFAULT '',
  has_button INTEGER NOT NULL DEFAULT 1,
  visible_on_enter INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  x_pct REAL NOT NULL DEFAULT 0,
  y_pct REAL NOT NULL DEFAULT 0,
  w_pct REAL NOT NULL DEFAULT 100,
  h_pct REAL NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_scene_presentation_layers_scene ON scene_presentation_layers(scene_id);

-- Слои заглавного представления кампании — та же структура, владелец кампания.
CREATE TABLE IF NOT EXISTS campaign_presentation_layers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  image_path TEXT NOT NULL DEFAULT '',
  has_button INTEGER NOT NULL DEFAULT 1,
  visible_on_enter INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  x_pct REAL NOT NULL DEFAULT 0,
  y_pct REAL NOT NULL DEFAULT 0,
  w_pct REAL NOT NULL DEFAULT 100,
  h_pct REAL NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_campaign_presentation_layers_campaign ON campaign_presentation_layers(campaign_id);

-- Состояние экрана показа: серверный источник правды (окно игроков
-- переживает перезагрузку). Пишет только пульт. mode: black | scene | cover | map.
CREATE TABLE IF NOT EXISTS session_show_state (
  session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'black',
  scene_id INTEGER REFERENCES story_scenes(id) ON DELETE SET NULL,
  map_id INTEGER REFERENCES maps(id) ON DELETE SET NULL,
  visible_layer_ids TEXT NOT NULL DEFAULT '[]',
  shown INTEGER NOT NULL DEFAULT 0,
  display TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS story_arc_transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_arc_id INTEGER NOT NULL REFERENCES story_arcs(id) ON DELETE CASCADE,
  to_arc_id INTEGER NOT NULL REFERENCES story_arcs(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  -- Чья это связь: NULL — заготовка сеттинга, число — свой набор кампании
  -- (блок D4). Кампания не наследует связи построчно: первая же правка внутри
  -- кампании копирует ВЕСЬ набор сеттинга (решение D0 §12), и дальше кампания
  -- ведёт свой. Построчное наследование дало бы картину, где часть стрелок
  -- твои, часть чужие, а отсутствие связи стало бы невидимой сущностью.
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE
);
-- Уникальность — отдельным индексом, а не ограничением таблицы: в ограничении
-- нельзя написать IFNULL, а без него две одинаковые связи сеттинга (обе с
-- campaign_id = NULL) считались бы разными — в SQLite NULL не равен NULL.
-- Сами индексы заводятся в db.ts, а не здесь: этот файл выполняется ДО
-- миграций, и на базе, заведённой раньше колонки campaign_id, CREATE INDEX
-- здесь падает «no such column» и не даёт серверу подняться вовсе. Ровно на
-- эти же грабли наступили колонкой owner_type у canvas_boards.
CREATE INDEX IF NOT EXISTS idx_story_arc_transitions_from ON story_arc_transitions(from_arc_id);

-- Заготовка вечера: какие сцены Мастер набрал на эту сессию.
--
-- Хранятся именно СЦЕНЫ, а не отметки приключений и глав. Галочка главы в
-- подготовке — просто способ добавить её сцены разом. Разница видна на одном
-- сценарии: отметили главу, потом в приключение добавилась новая сцена — при
-- хранении отметок она молча приедет в подготовленную сессию, которую Мастер
-- не готовил и в глаза не видел.
--
-- Порядка у заготовки нет: это набор, показываемый деревом в порядке самого
-- приключения. Вручную собранная очередь отвергнута — она ломается на первой
-- развилке, а «куда дальше» пульт берёт из переходов.
--
-- На следующую сессию переезжают заготовленные, но НЕ сыгранные: что играли,
-- знает session_scenes.
CREATE TABLE IF NOT EXISTS session_planned_scenes (
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  scene_id INTEGER NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (session_id, scene_id)
);
CREATE INDEX IF NOT EXISTS idx_session_planned_scene ON session_planned_scenes(scene_id);

-- Журнал запусков сцен: лента вечера, а не список посещённого. Последняя
-- строка — это «где мы сейчас» (переживает перезагрузку страницы), весь
-- журнал — «что прошли», из чего Мастер одной кнопкой набирает «Основные
-- события сессии».
--
-- Возврат в пройденную сцену пишется НОВОЙ строкой: «таверна → подземелье →
-- таверна» рассказывает про сессию больше, чем «таверна, подземелье».
--
-- Отдельно от campaign_scene_state: та отвечает «пройдено ли это в кампании
-- вообще», эта — «что было в этот вечер и в каком порядке».
CREATE TABLE IF NOT EXISTS session_scenes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  scene_id INTEGER NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
  launched_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_session_scenes_session ON session_scenes(session_id, id);

-- Лента сессии (гриллинг 2026-09-28): заменила текстовое поле
-- sessions.main_events. Мастер пишет по ходу игры сообщениями, каждое —
-- отдельная строка со своим временем. inworld_date — дата в мире на момент
-- записи ("Y-M-D", NULL — полоса времени не ведётся). Упоминания из текста
-- ведут в generic_links от самой сессии (from_type='session').
CREATE TABLE IF NOT EXISTS session_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  inworld_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_session_notes_session ON session_notes(session_id, id);

-- Per-campaign playthrough progress. Kept out of story_scenes on purpose:
-- marking a scene "пройдена" must not spawn a copy-on-write override, which
-- is what writing to the scene row itself would mean.
CREATE TABLE IF NOT EXISTS campaign_scene_state (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  scene_id INTEGER NOT NULL REFERENCES story_scenes(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | done | skipped
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (campaign_id, scene_id)
);

-- A бестиарий entry (setting_beings with category='bestiary') can reference
-- monster templates in the compendiums of several systems at once — the same
-- creature kind run under D&D and under another system. Distinct from
-- setting_beings.base_monster_id, which marks "this named personality was
-- cloned from that one template".
CREATE TABLE IF NOT EXISTS being_compendium_links (
  being_id INTEGER NOT NULL REFERENCES setting_beings(id) ON DELETE CASCADE,
  compendium_entry_id INTEGER NOT NULL REFERENCES compendium_entries(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (being_id, compendium_entry_id)
);

CREATE TABLE IF NOT EXISTS artifact_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artifact_id INTEGER NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  title TEXT DEFAULT '',
  content TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS generic_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_type TEXT NOT NULL,
  from_id INTEGER NOT NULL,
  to_type TEXT NOT NULL,
  to_id INTEGER NOT NULL,
  section TEXT, -- optional namespace so the same owner can have several distinct drop-zone lists
  origin TEXT NOT NULL DEFAULT 'planned', -- 'planned' | 'live' (dropped in during the session pult)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(from_type, from_id, to_type, to_id, section)
);

CREATE TABLE IF NOT EXISTS link_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL REFERENCES generic_links(id) ON DELETE CASCADE,
  title TEXT DEFAULT '',
  content TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Campaign-specific in-world calendar events, created from the campaign's
-- custom calendar tab (right-click on a day) or from the "События" list.
CREATE TABLE IF NOT EXISTS campaign_calendar_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  -- Краткое описание для строки хроники; развёрнутый текст и последствия
  -- живут в профиле события (участники и локации — в общем графе связей).
  description TEXT DEFAULT '',
  visible_to_players INTEGER NOT NULL DEFAULT 0,
  player_text TEXT NOT NULL DEFAULT '',
  full_description TEXT DEFAULT '',
  consequences TEXT DEFAULT '',
  inworld_year INTEGER NOT NULL,
  inworld_month INTEGER NOT NULL,
  inworld_day INTEGER NOT NULL,
  -- Точность даты: century | decade | year | month | day.
  --
  -- Не выбирается из списка — её задаёт масштаб, на котором событие поставили
  -- или перетащили на оси. Бросили на полосу десятилетия — «десятилетие»;
  -- зазумились до дней и подвинули — стало точным до дня. Уточнение и сдвиг —
  -- один жест на разных зумах.
  --
  -- Запись «1492-06-15, точность month» читается как «июнь 1492»; 15-е —
  -- место при сортировке. Отдельного поля «примерно» рядом с точной датой нет:
  -- два поля даты у одной записи дают вопрос «какое из них правда» при каждом
  -- чтении.
  date_precision TEXT NOT NULL DEFAULT 'day',
  -- Конец периода: «осада длилась три месяца». Пусто — событие точечное.
  -- Период и неточность — разные вещи и рисуются по-разному: период сплошной
  -- полосой с засечками, неточность размытой. Неточное событие ждёт
  -- уточнения, а период уже точен и уточнять в нём нечего.
  inworld_year_end INTEGER,
  inworld_month_end INTEGER,
  inworld_day_end INTEGER,
  -- upcoming | happened | cancelled.
  --
  -- «Отменено» нужно и хронике мира: в неё пишут и будущее — пророчество,
  -- затмение, коронацию. Без этого статуса Мастер, помешавший событию, обязан
  -- его удалить и потеряет память о том, что это планировалось и почему не
  -- вышло, — а через месяц вспомнить захочется именно это.
  status TEXT NOT NULL DEFAULT 'happened',
  -- Чем ОТМЕНИЛОСЬ: что игроки сделали, чтобы этого не произошло. Чем
  -- отменяется (в отличие от «чем отменилось») отдельным полем не пишется:
  -- это связь, и стрелка от сцены к событию на полотне скажет то же самое, но
  -- переживёт переименование.
  cancel_note TEXT NOT NULL DEFAULT '',
  important INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  avatar_image_path TEXT,
  thumbnail_image_path TEXT
);

-- A being/community can inhabit several locations (and a location can host
-- several beings/communities) — many-to-many, replacing the old single
-- setting_beings.location_id as the source of truth for the UI.
CREATE TABLE IF NOT EXISTS being_locations (
  being_id INTEGER NOT NULL REFERENCES setting_beings(id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES setting_locations(id) ON DELETE CASCADE,
  PRIMARY KEY (being_id, location_id)
);

CREATE TABLE IF NOT EXISTS community_locations (
  community_id INTEGER NOT NULL REFERENCES setting_communities(id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES setting_locations(id) ON DELETE CASCADE,
  PRIMARY KEY (community_id, location_id)
);

-- Recurring or one-off in-world dates tied to a being or community
-- ("Важные даты") — surfaced on the setting's own calendar preview and on
-- the calendars of every campaign using that setting.
CREATE TABLE IF NOT EXISTS important_dates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL, -- being | community | location | character
  owner_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  date_type TEXT DEFAULT '',
  color TEXT DEFAULT '',
  custom_rule TEXT DEFAULT '',
  recurrence TEXT NOT NULL DEFAULT 'once', -- once | annual | monthly | weekly | custom
  year INTEGER,  -- used when recurrence = once
  month INTEGER, -- used when recurrence = once | annual
  day INTEGER NOT NULL,
  source_event_id INTEGER REFERENCES setting_calendar_events(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One-off in-world calendar events owned by a setting ("Хроника мира"),
-- created from the setting's own calendar tab. On creation, a copy is
-- inserted into campaign_calendar_events for every campaign currently using
-- this setting, so campaigns can freely edit/delete their own copy without
-- touching this source row (deliberately not linked back — see settings.ts).
CREATE TABLE IF NOT EXISTS setting_calendar_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  -- Краткое описание для строки хроники; развёрнутый текст и последствия
  -- показывает профиль события (участники и локации — в общем графе связей).
  description TEXT DEFAULT '',
  full_description TEXT DEFAULT '',
  consequences TEXT DEFAULT '',
  -- Игроцкий текст (Кабинет игрока, 2026-09-12): см. setting_locations.
  player_text TEXT NOT NULL DEFAULT '',
  inworld_year INTEGER NOT NULL,
  inworld_month INTEGER NOT NULL,
  inworld_day INTEGER NOT NULL,
  -- Точность даты: century | decade | year | month | day.
  --
  -- Не выбирается из списка — её задаёт масштаб, на котором событие поставили
  -- или перетащили на оси. Бросили на полосу десятилетия — «десятилетие»;
  -- зазумились до дней и подвинули — стало точным до дня. Уточнение и сдвиг —
  -- один жест на разных зумах.
  --
  -- Запись «1492-06-15, точность month» читается как «июнь 1492»; 15-е —
  -- место при сортировке. Отдельного поля «примерно» рядом с точной датой нет:
  -- два поля даты у одной записи дают вопрос «какое из них правда» при каждом
  -- чтении.
  date_precision TEXT NOT NULL DEFAULT 'day',
  -- Конец периода: «осада длилась три месяца». Пусто — событие точечное.
  -- Период и неточность — разные вещи и рисуются по-разному: период сплошной
  -- полосой с засечками, неточность размытой. Неточное событие ждёт
  -- уточнения, а период уже точен и уточнять в нём нечего.
  inworld_year_end INTEGER,
  inworld_month_end INTEGER,
  inworld_day_end INTEGER,
  -- upcoming | happened | cancelled.
  --
  -- «Отменено» нужно и хронике мира: в неё пишут и будущее — пророчество,
  -- затмение, коронацию. Без этого статуса Мастер, помешавший событию, обязан
  -- его удалить и потеряет память о том, что это планировалось и почему не
  -- вышло, — а через месяц вспомнить захочется именно это.
  status TEXT NOT NULL DEFAULT 'happened',
  -- Чем ОТМЕНИЛОСЬ: что игроки сделали, чтобы этого не произошло. Чем
  -- отменяется (в отличие от «чем отменилось») отдельным полем не пишется:
  -- это связь, и стрелка от сцены к событию на полотне скажет то же самое, но
  -- переживёт переименование.
  cancel_note TEXT NOT NULL DEFAULT '',
  important INTEGER NOT NULL DEFAULT 0,
  visible_to_players INTEGER NOT NULL DEFAULT 0, -- explicit GM reveal, shown via the player sync API
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  avatar_image_path TEXT,
  thumbnail_image_path TEXT
);

-- Large named year ranges ("Эпоха") a GM can define to group the Хроника
-- мира event list by Эпоха > Столетие > Десятилетие > Года > События instead
-- of a flat chronological list. An era spans from its own start_year up to
-- (but not including) the next era's start_year, ordered by start_year — no
-- explicit end_year column, so eras can't overlap or leave gaps by accident.

-- Цикл сеттинга: «каждые N дней, начиная с такой-то даты».
--
-- Обобщённый, а не «луна с фазами». Нынешние повторения
-- (important_dates.recurrence = once | annual | monthly) не покрывают луну с
-- периодом 28 дней в году из 360, а отдельная сущность «луна» стоила бы
-- столько же и покрыла бы только луны. Цикл берёт заодно приливы, ярмарку раз
-- в десять дней, смену стражи и мир с двумя лунами разного периода.
-- Приложению не нужно знать, что такое луна: ему нужно считать «каждые N
-- дней» и подписывать точки.
CREATE TABLE IF NOT EXISTS setting_cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  period_days INTEGER NOT NULL,
  -- Дата отсчёта: с неё цикл начинает первый оборот.
  anchor_year INTEGER NOT NULL,
  anchor_month INTEGER NOT NULL,
  anchor_day INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_setting_cycles_setting ON setting_cycles(setting_id);

-- Именованная точка внутри оборота: «полнолуние» на 14-м дне, «новолуние» на
-- 28-м. Необязательна — цикл без точек это просто «каждые N дней».
CREATE TABLE IF NOT EXISTS setting_cycle_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cycle_id INTEGER NOT NULL REFERENCES setting_cycles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT,
  -- Смещение в днях от начала оборота, 0 — сам день отсчёта.
  day_offset INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_setting_cycle_points_cycle ON setting_cycle_points(cycle_id);

CREATE TABLE IF NOT EXISTS setting_calendar_eras (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_year INTEGER NOT NULL,
  timeline_id INTEGER REFERENCES setting_calendar_timelines(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS setting_calendar_timelines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Simple app-wide key/value store (e.g. the "Главная" page background image).
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- Toggleable "modules": a system or setting that can be imported and later
-- enabled/disabled without losing data (disable = archive the materialized
-- system/setting, enable = restore it or, on first enable, import source_json).
CREATE TABLE IF NOT EXISTS modules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL, -- 'system' | 'setting'
  name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'local', -- 'local' (wraps a pre-existing row) | 'imported' (has source_json)
  source_json TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  system_id INTEGER REFERENCES systems(id) ON DELETE SET NULL,
  setting_id INTEGER REFERENCES settings(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  remote_id TEXT, -- GitHub catalog manifest.json entry id, if installed from there
  remote_version TEXT -- last installed catalog version, for update-available checks
);

-- Per-system compendium: each system owns an ordered list of sections (tabs),
-- and each section holds compendium_entries. Entries self-reference via
-- parent_id to form hierarchy (Class → subclasses/features). `kind` drives the
-- structured field schema on the frontend; `data` holds type-specific fields
-- as JSON; `level` is promoted to a column because it's a common sort/filter.
CREATE TABLE IF NOT EXISTS system_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  system_id INTEGER NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'wiki', -- wiki | class | spell | item | species | feat | background | monster
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS compendium_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  system_id INTEGER NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
  section_id INTEGER NOT NULL REFERENCES system_sections(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES compendium_entries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'wiki',
  name TEXT NOT NULL DEFAULT '',
  level INTEGER,
  data TEXT DEFAULT '{}',
  description TEXT DEFAULT '',
  -- Имена записи, как у сущностей сеттинга: синонимы и оригинальное
  -- (обычно английское) название ищутся наравне с name, короткое имя
  -- подписывает пин на карте локации — записи компендиума на карту
  -- перетаскиваются так же, как существа сеттинга.
  aliases TEXT NOT NULL DEFAULT '[]',
  name_original TEXT NOT NULL DEFAULT '',
  short_name TEXT,
  -- Карточка существа, как у setting_beings: личность наследует эти три поля
  -- у своего шаблона на лету, пока не заполнит свои (секрет не наследуется).
  combat_roles TEXT NOT NULL DEFAULT '[]',
  tactics TEXT NOT NULL DEFAULT '[]',
  secret TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- История и Поведение существа бестиария, зеркало being_chapters. Ни
-- campaign_id, ни visible_to_players: шаблон системы к кампании не привязан
-- и игроку не синхронизируется, показывают игрокам существо сеттинга.
CREATE TABLE IF NOT EXISTS compendium_entry_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES compendium_entries(id) ON DELETE CASCADE,
  section TEXT NOT NULL DEFAULT '', -- history | behavior
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_compendium_entry_chapters_entry
  ON compendium_entry_chapters(entry_id);

-- Polymorphic multi-image gallery for characters, setting_beings, locations,
-- communities, and campaign player-sections (see gallery_images: no FK since
-- owner_type is polymorphic, same pattern as statblocks/important_dates).
CREATE TABLE IF NOT EXISTS gallery_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL, -- 'character' | 'being' | 'location' | 'community' | 'campaign_player_section'
  owner_id INTEGER NOT NULL,
  image_path TEXT NOT NULL,
  caption TEXT DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  source_image_id INTEGER
);

-- Custom GM-defined subsections under a campaign's "Для игроков" tab. Each
-- is either a gallery (content = gallery_images rows owned by this section)
-- or an articles list (content = campaign_player_articles rows below).
-- Visibility is granted per-player via player_visibility_grants — creating
-- a section here does not reveal it to anyone.
CREATE TABLE IF NOT EXISTS campaign_player_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'articles', -- gallery | articles
  folder_path TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS campaign_player_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL REFERENCES campaign_player_sections(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Per-player, per-campaign reveal grants backing the "Для игроков" tabs on
-- both campaign and setting profiles. A row means "this player, in this
-- campaign, can see this target". target_type covers both campaign-owned
-- content (campaign_player_section — whole-subsection grant implicitly
-- reveals every article/image under it unless a narrower
-- campaign_player_article grant model is needed later; campaign_player_article
-- for a single-article override) and setting-owned content reused as-is
-- (setting_location, setting_being, setting_community, setting_calendar_event
-- for "История"/Хроника мира). Setting content is granted per campaign since
-- the same setting can be shared by multiple campaigns with different players.
CREATE TABLE IF NOT EXISTS player_visibility_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL, -- campaign_player_section | campaign_player_article | setting_location | setting_being | setting_community | setting_calendar_event
  target_id INTEGER NOT NULL,
  -- Ступень выдачи (Кабинет игрока, 2026-09-12): 'mentioned' (упомянута — имя,
  -- вид, картинка) | 'open' (открыта — всё, кроме мастерских полей). Умолчание
  -- 'open': грант исторически означал именно это, и любое другое умолчание
  -- молча урезало бы уже розданное.
  access_level TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(campaign_id, player_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS idx_player_visibility_grants_target ON player_visibility_grants(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_player_visibility_grants_campaign_player ON player_visibility_grants(campaign_id, player_id);

-- Player-authored "Исследование мира" journal — simple существо/локация/
-- предмет/событие entries a player creates about what their party has
-- learned in-world. Shared across the whole campaign party (not private per
-- player) — player_id just records who wrote the entry, it's not an access
-- filter. extra_field holds the one kind-specific value: место обитания for
-- being, обитатели for location; unused (empty) for item/event.
CREATE TABLE IF NOT EXISTS world_exploration_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  -- Дневник ведёт персонаж, а не игрок: у двух персонажей одного игрока в
  -- одной кампании — два независимых дневника. Из игроков видит только автор;
  -- Мастер читает все (решения 2026-09-07 и 2026-09-28).
  -- NULL — запись, чей персонаж ещё не выбран (игрок пишет до того, как завёл
  -- персонажа, или у него их несколько и он ещё не сказал, чей это дневник).
  character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
  kind TEXT NOT NULL, -- being | location | item | event | '' (без метки)
  name TEXT NOT NULL DEFAULT '', -- необязательный заголовок заметки
  description TEXT NOT NULL DEFAULT '', -- текст заметки, единственное обязательное
  extra_field TEXT NOT NULL DEFAULT '', -- legacy: слито в description миграцией 2026-09-02, не используется
  avatar_image_path TEXT,
  folder_path TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  -- К какой сессии заметка (гриллинг 2026-09-28, Q10): идущая, иначе
  -- запланированная на сегодня, иначе последняя проведённая. NULL — записи
  -- до этой колонки и записи, заведённые в дневнике вне сессий.
  session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_world_exploration_entries_campaign ON world_exploration_entries(campaign_id, kind);

-- Вкладки дневника игрока (F-51, разбор Q60–Q64 2026-09-18). Раньше вкладка
-- была только именем в folder_path записей и пропадала вместе с последней
-- записью, а завести пустую было нельзя. Теперь список вкладок — эти строки;
-- записи по-прежнему ссылаются на вкладку по имени. Порядок — по id, то есть
-- по времени заведения.
CREATE TABLE IF NOT EXISTS player_journal_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (campaign_id, player_id, name)
);
-- Индекс по character_id создаётся не здесь, а миграцией в db.ts: CREATE TABLE
-- IF NOT EXISTS не добавляет колонку в уже существующую таблицу, и на базе,
-- заведённой до 2026-09-02, этот CREATE INDEX падал бы "no such column:
-- character_id" — то есть весь exec(schema) обрывался бы до всех ALTER'ов.

-- Послание Мастера. Показывается адресату: target_type='player' — только
-- этому игроку, 'campaign' — всем в кампании, 'character' — на обороте карты
-- одного персонажа (гриллинг 2026-09-04, Q17). Персонаж — не то же самое, что
-- игрок: у игрока их бывает несколько, а «твой амулет теплеет» адресовано
-- одному из них.
--
-- read_at ставит сам адресат (Q18): прочитанное уходит с оборота, а Мастер
-- видит, что дошло, не спрашивая вслух — вопрос вслух и есть провал секрета.
-- Удаление по-прежнему за Мастером: прочтение прячет, но не уничтожает.
CREATE TABLE IF NOT EXISTS gm_reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL, -- player | campaign | character
  target_id INTEGER NOT NULL,
  message TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  due_session_id INTEGER -- «к сессии №N»; номер/дата — при чтении, services/reminderDue.ts
);
CREATE INDEX IF NOT EXISTS idx_gm_reminders_target ON gm_reminders(target_type, target_id);

-- Передача вещи между персонажами игроков (этап 4б, решение владельца
-- 2026-09-06). Машина: offered → accepted (accepted → returned | claimed),
-- offered → declined | expired. Деньги (kind='money') мгновенные: строка
-- сразу claimed. kinds: item — обычная вещь, replica — созданная умением
-- (фиолетовая, «создал имя»).
--
-- Строка — только учёт: сами вещи живут locked-строками в листах
-- (transferOut у отправителя, transferIn у получателя), их пишет сервер —
-- игрок в чужой лист писать не может. item_json — слепок вещи без qty.
-- Отказ и чек о деньгах доставляются строкой gm_reminders персонажу.
CREATE TABLE IF NOT EXISTS character_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  sender_name TEXT NOT NULL DEFAULT '',
  recipient_character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  recipient_name TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'item',
  item_name TEXT NOT NULL DEFAULT '',
  item_json TEXT NOT NULL DEFAULT '{}',
  qty INTEGER NOT NULL DEFAULT 1,
  coins_json TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'offered',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_character_transfers_parties ON character_transfers(sender_character_id, recipient_character_id, state);

-- Initiative tracker rows for the "Пульт сессии" cockpit (replaces the
-- global "Мешок" widget in the search panel while on a session's live
-- page). `id` doubles as the insertion-order tiebreak when sorting.
CREATE TABLE IF NOT EXISTS initiative_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  entity_type TEXT,
  entity_id INTEGER,
  name TEXT NOT NULL,
  dex_modifier INTEGER NOT NULL DEFAULT 0,
  initiative INTEGER,
  max_hp INTEGER,
  current_hp INTEGER,
  temp_hp INTEGER,
  dead INTEGER NOT NULL DEFAULT 0,
  conditions TEXT NOT NULL DEFAULT '[]',
  -- Что это за строка. creature — боец (в том числе вбитый руками, без
  -- entity_type); lair — действие логова, environment — действие окружения,
  -- custom — своё событие Мастера. У трёх последних нет хитов и нечему
  -- умирать, поэтому и колонка своя: пустой entity_type уже занят другим
  -- смыслом — «существо, вбитое руками», а это обычный боец.
  -- litm_challenge, litm_scene — расклад режима «Вызовы» Legend in the Mist:
  -- инициативы и хитов нет, всё в state (shared/src/litm/conflict.ts).
  kind TEXT NOT NULL DEFAULT 'creature',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- Состояние гнезда боевого режима (JSON): реакция, запасы, легендарное,
  -- перезарядка, заметка логова. Хиты и состояния — своими колонками выше.
  state TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_initiative_entries_session ON initiative_entries(session_id);

-- Бои (боевой режим, шаг 4, Q21–Q24): от «Старт» до «Конец боя». Бой
-- принадлежит сессии, где начался; незаконченный переезжает в следующую
-- (carry_campaign_id — ждёт сессию, которой ещё нет).
CREATE TABLE IF NOT EXISTS battles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  carry_campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_battles_session ON battles(session_id);

-- Время боя по сессиям (Q82): таймер — сумма seconds и идущий отрезок с
-- started_at. ended — бой кончился в этой сессии. Всё изменчивое у боя —
-- здесь и в логе, по сессии: тестовый прогон откатывает их своей сессией.
CREATE TABLE IF NOT EXISTS battle_spans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  battle_id INTEGER NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seconds INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  ended INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_battle_spans_battle ON battle_spans(battle_id);
CREATE INDEX IF NOT EXISTS idx_battle_spans_session ON battle_spans(session_id);

-- Лог боя (Q15–Q16, Q67–Q80): строка — одно действие. changes — разница по
-- полям (shared/battleLog.ts), по ней отмена и итоги. kind: turn — смена
-- хода, event — действие с пульта, sheet — правка листа не с пульта (Q69,
-- без отмены), note — бойца добавили. author — у sheet: кто правил (Q78).
CREATE TABLE IF NOT EXISTS battle_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  battle_id INTEGER NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  round INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('turn','event','sheet','note')),
  text TEXT NOT NULL,
  sub TEXT NOT NULL DEFAULT '',
  changes TEXT NOT NULL DEFAULT '[]',
  author TEXT NOT NULL DEFAULT '',
  undone INTEGER NOT NULL DEFAULT 0,
  blocked TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_battle_log_battle ON battle_log(battle_id, id);
CREATE INDEX IF NOT EXISTS idx_battle_log_session ON battle_log(session_id);

-- "Also present in this setting" tags for the global Ресурсы library —
-- separate from a resource's/playlist's single "home" scope, which stays
-- untouched. Not folded into generic_links: that table's NODE_TABLES
-- (links.ts) backs the graph/label-resolution system and doesn't know
-- "playlist" as a node type.
CREATE TABLE IF NOT EXISTS resource_setting_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL, -- 'resource' | 'playlist'
  owner_id INTEGER NOT NULL,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(owner_type, owner_id, setting_id)
);
CREATE INDEX IF NOT EXISTS idx_resource_setting_links_owner ON resource_setting_links(owner_type, owner_id);

-- Content-hash registry backing upload dedup (see services/vaultDedup.ts):
-- every upload that goes through storeDeduped() is hashed, and if the same
-- bytes were already uploaded somewhere else, the new path becomes an NTFS
-- hard link to that existing file instead of a second physical copy — same
-- directory structure/paths as before (nothing else in the app changes),
-- zero extra disk usage, and deleting one entity's copy never breaks
-- another's (the OS keeps the data alive as long as any link remains).
-- `path` is just the most-recently-seen still-existing link for a hash, used
-- as the hardlink source for the next duplicate upload — not a "the" owner.
CREATE TABLE IF NOT EXISTS vault_files (
  hash TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Files moved here (instead of deleted) when a user removes the *last*
-- remaining link to some content (see services/vaultDedup.ts's
-- deleteWithArchiveChoice) and chooses "archive" over "delete forever" —
-- reviewable/restorable from the Archive page's "Файлы" tab.
CREATE TABLE IF NOT EXISTS archived_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  original_owner_type TEXT NOT NULL,
  original_owner_id INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  archive_path TEXT NOT NULL,
  size INTEGER NOT NULL,
  archived_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Отмена удаления картинки галереи. Живёт ровно столько, сколько висит тост:
-- строка `gallery_images` при удалении исчезает, и восстановить её потом
-- нечем — ни позиции, ни подписи, ни владельца в `archived_files` нет.
-- Отдельная таблица, а не мягкое удаление у самой картинки: `gallery_images`
-- читают шесть мест (галерея, раздел игрока, выгрузка сеттинга, сироты,
-- диагностика), и добавлять им всем фильтр ради восьми секунд отмены —
-- несоразмерно.
CREATE TABLE IF NOT EXISTS gallery_image_undo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  archived_file_id INTEGER NOT NULL,
  owner_type TEXT NOT NULL,
  owner_id INTEGER NOT NULL,
  image_path TEXT NOT NULL,
  caption TEXT DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Импорт книги приключений (docs/adventure-import/format.md). Батч — один
-- залитый файл; key_map_json хранит соответствие «ключ модели → тип:id», чтобы
-- второй файл той же книги видел ключи первого, а откат знал, что удалять.
CREATE TABLE IF NOT EXISTS import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  format TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'ru',
  setting_key TEXT NOT NULL DEFAULT '',
  source_title TEXT NOT NULL DEFAULT '',
  source_part TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  counts_json TEXT NOT NULL DEFAULT '{}',
  key_map_json TEXT NOT NULL DEFAULT '{}',
  warnings_json TEXT NOT NULL DEFAULT '[]',
  created_setting INTEGER NOT NULL DEFAULT 0, -- сеттинг создан этим импортом: откат удалит и его
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Поимённый список созданных строк. Дочерние строки уходят каскадом по FK, но
-- полиморфные generic_links / entity_relations / important_dates каскада не
-- имеют — без этого списка откат был бы гаданием.
CREATE TABLE IF NOT EXISTS import_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  -- Прежнее значение изменённого поля: откат склейки синонимов.
  payload TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_import_records_batch ON import_records(batch_id);

-- ---------------------------------------------------------------- полотно
--
-- Раскладка узлового редактора («Полотно»). Позиция ноды принадлежит холсту,
-- а не сущности, и это не мелочь оформления, а два конкретных требования.
--
-- Первое: одна и та же сцена (или существо, когда полотно поедет дальше
-- приключений) должна лежать сразу на нескольких холстах, каждый раз в своём
-- месте. Колонка на строке сущности даёт ровно одну позицию на всё.
--
-- Второе, и оно серьёзнее: у сцен есть copy-on-write слой кампании
-- (campaign_id + source_scene_id — см. story_scenes выше). Запись координат в
-- саму строку сцены означала бы, что сдвиг ноды мышкой внутри кампании
-- порождает копию сцены: Мастер подвинул квадратик, чтобы не мешал, и молча
-- отвязал сцену от оригинала. Поэтому раскладка живёт на слое сеттинга и
-- copy-on-write не запускает.
--
-- Отсюда же мёртвый задел story_scenes.canvas_x/canvas_y: он рассчитывал на
-- первый вариант и не используется. Убрать его отдельной миграцией, когда
-- полотно поедет в работу.
CREATE TABLE IF NOT EXISTS canvas_boards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Пока единственный вид: 'arc' — холст одного приключения. Полиморфно с
  -- прицелом на холсты лора и сессии, поэтому FK нет (как у generic_links).
  scope_type TEXT NOT NULL,
  scope_id INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  -- Владелец свободной доски (блок D1): 'setting' | 'campaign' | NULL (ничья).
  -- Намеренно НЕ через scope_type: досок у одного сеттинга может быть много, а
  -- UNIQUE(scope_type, scope_id) разрешает ровно одну — эта уникальность нужна
  -- схеме сеттинга (scope_type='setting'), где вторая схема и должна быть
  -- запрещена. Два разных отношения — две разные механики. FK нет, как у
  -- scope_* и generic_links: тип полиморфный.
  owner_type TEXT,
  owner_id INTEGER,
  -- Архивация доски: «Удалить» на Полотне означает «в архив», как у
  -- приключений и сцен. Добивание насовсем — из общего Архива приложения.
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(scope_type, scope_id)
);
-- Индекс по владельцу заводится в db.ts, а не здесь: этот файл выполняется ДО
-- миграций, и на базе, заведённой раньше колонок owner_*, CREATE INDEX здесь
-- падает «no such column» ещё до того, как миграция успеет их добавить.

-- Нода на холсте — это ссылка на реальную запись плюс её место.
--
-- У строки два разных смысла, и это намеренно.
--
-- Ноды СЦЕН выводятся из приключения: холст показывает все его сцены, а
-- строка здесь нужна только чтобы запомнить, куда ноду подвинули. У
-- неподвинутой позиция вычисляется раскладкой по умолчанию, и холст свежего
-- приключения не требует ни одной записи.
--
-- Ноды СУЩНОСТЕЙ и НАБОРОВ выводить не из чего: в приключении на двадцать
-- сцен подцеплено под сотню существ и локаций, и показывать их все значит
-- заставить Мастера расчищать схему вместо того, чтобы её рисовать. Поэтому
-- такая нода существует ровно потому, что её сюда положили, и строка здесь —
-- и есть факт её существования на этом холсте.
--
-- Отсюда же разный смысл удаления: убрать ноду сущности — убрать строку
-- отсюда, и связь «участник сцены» при этом остаётся жить. Связь снимается
-- отсоединением стрелки, а не уборкой квадратика.
CREATE TABLE IF NOT EXISTS canvas_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
  -- scene | being | location | artifact | community | compendium_entry | bundle | sticker | image | frame | check | adventure
  node_type TEXT NOT NULL,
  node_id INTEGER NOT NULL,
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0,
  z_index INTEGER NOT NULL DEFAULT 0,
  -- Рамка, на которую ноду бросили. Только у тех, у кого своей главы нет:
  -- сущность, стикер, картинка, пин. У сцены и проверки родитель выводится
  -- из данных (arc_id сцены) и сюда не пишется. Геометрия решает один раз —
  -- в момент броска на рамку. Ключ строкой (`chapter:26` / `frame:4`), а не
  -- числом: рамок два вида, и числом их не различить.
  parent_key TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(board_id, node_type, node_id)
);
CREATE INDEX IF NOT EXISTS idx_canvas_nodes_board ON canvas_nodes(board_id);

-- Набор — универсальный объединитель узлового редактора: своё имя, внутри
-- перечисление сущностей с количеством, один выход. Отряд гоблинов, связка
-- ключей, три двери подземелья.
--
-- Типизируется содержимым: что положили первым, того набор и есть. Набор
-- существ втыкается только во вход «участники», набор предметов — только в
-- «предметы». Без этого правила универсальный объединитель ломает то, ради
-- чего у сцены три отдельных входа.
--
-- Своей записью, а не при полотне: поэтому переносится между полотнами и
-- уезжает с экспортом приключения на тех же условиях, что сцена — едет
-- структура, привязки едут ссылками.
--
-- Переиспользуется по правилу заготовки, той же парой колонок, что у сцены:
-- in_library — лежит на полке; library_bundle_id — эта строка есть вставка
-- такого набора и следует за ним, пока её не тронули. Правило одно на весь
-- редактор: две несовместимые механики переиспользования гарантируют вопрос
-- «почему тут правка разошлась, а тут разъехалась».
-- uid у набора нет намеренно, хотя экспорт его потребует: список UID_TABLES в
-- db.ts обязан совпадать с MENTIONABLE, а набор не упоминается в текстах.
-- Заводить колонку впрок — это ровно тот мёртвый задел, каким оказались
-- story_scenes.canvas_x/canvas_y; добавится, когда наборы поедут в экспорт.
CREATE TABLE IF NOT EXISTS canvas_bundles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '',
  -- being | artifact | location | compendium_entry — вид содержимого.
  -- Пусто у пустого набора: он ещё ничем не стал.
  content_type TEXT,
  library_bundle_id INTEGER REFERENCES canvas_bundles(id) ON DELETE CASCADE,
  in_library INTEGER NOT NULL DEFAULT 0,
  -- Метка «где заведён», а не владение — как у заготовки и у наборов пульта
  -- звука. Удаление сеттинга набор переживает.
  setting_id INTEGER REFERENCES settings(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_canvas_bundles_library ON canvas_bundles(library_bundle_id);

-- Сколько именно: «4», «1к6», «2к4+1».
--
-- Свойство СВЯЗИ, а не существа: в одной сцене гоблинов четверо, в другой
-- 1к6, а гоблин один и тот же. Спутник, а не колонка в generic_links: та
-- держит на себе всё приложение, и колонка, осмысленная в одной секции из
-- двадцати, через полгода никем не удаляется.
--
-- Один ключ — строка generic_links, поэтому таблица обслуживает разом состав
-- сцены (scene_participants) и состав набора (from_type = 'bundle').
CREATE TABLE IF NOT EXISTS link_cast (
  link_id INTEGER PRIMARY KEY REFERENCES generic_links(id) ON DELETE CASCADE,
  -- Свободная строка на входе, разбирается как бросок при показе: что не
  -- разобралось, показывается текстом и в инициативу не размножается.
  qty TEXT NOT NULL DEFAULT ''
);

-- Исходы проверки. Раньше это были два текстовых поля story_scene_checks
-- .on_success/.on_failure, и ветвление подземелья было спрятано внутри
-- строки: «провалил — попадает в яму» читается человеком, но не рисуется
-- схемой и не переживает переименования ямы.
--
-- Число исходов задаёт система, а не программа: в D&D их два, в Legends in
-- the Mist три, в Daggerheart четыре. Поэтому список свободный — по два
-- («Успех», «Провал») при создании проверки, дальше Мастер добавляет и
-- переименовывает. Прибитые четыре означали бы две вечно пустые дырки в
-- каждой d20-проверке, а Мастер начал бы их чем-то заполнять просто потому,
-- что они есть. Тот же довод, по которому difficulty оставлен свободным
-- текстом.
--
-- Полей два, а не одно. Подпись (`label`) — имя разъёма, короткое, его видно
-- на схеме. Последствие (`consequence`) — что при этом происходит, словами.
-- Слить их в одно значило бы либо потерять существующие тексты при переносе,
-- либо подписывать разъём абзацем.
--
-- target_type/target_id — необязательная связь: куда ведёт этот исход. Пока
-- это сцена (тогда исход рисуется ребром на холсте приключения); поле
-- полиморфное с прицелом на награду, артефакт и событие. FK нет по той же
-- причине, что у generic_links.
--
-- Входов у проверки нет намеренно: если у ноды стрелки сходятся с обеих
-- сторон, схема читается медленнее текста, ради которого её и рисовали.
-- Общее последствие на несколько проверок выражается тем, что несколько
-- исходов ведут в одну ноду.
CREATE TABLE IF NOT EXISTS story_check_outcomes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  check_id INTEGER NOT NULL REFERENCES story_scene_checks(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  consequence TEXT NOT NULL DEFAULT '',
  target_type TEXT,
  target_id INTEGER,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_story_check_outcomes_check ON story_check_outcomes(check_id);

-- Стикеры — свободные заметки на полотне (Q5, §5 Полотно: 6 пастелей, спокойные)
CREATE TABLE IF NOT EXISTS canvas_stickers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
  text TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'paper',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Изображения на полотне — png/webp/gif 5MB, drag-n-drop (Q6)
CREATE TABLE IF NOT EXISTS canvas_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  w REAL NOT NULL DEFAULT 320,
  h REAL NOT NULL DEFAULT 240,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Рамки-группы на фриформ-досках (Q4, выбор стикер+изображение → группа)
CREATE TABLE IF NOT EXISTS canvas_frames (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Группа',
  color TEXT NOT NULL DEFAULT '#2C3E50',
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0,
  w REAL NOT NULL DEFAULT 320,
  h REAL NOT NULL DEFAULT 240,
  -- Свёрнутость рамки (блок G6.3). Механизм переехал сюда с главы, когда та
  -- стала узлом-контейнером. В базе, а не в localStorage: иначе разойдётся с
  -- раскладкой, которая уже в базе.
  --
  -- По умолчанию 0, в отличие от главы. Главу сворачивали при первом открытии
  -- потому, что глав много и они пришли импортом; рамку Мастер только что
  -- нарисовал руками вокруг чего-то — свернуть её в тот же миг значит спрятать
  -- то, ради чего он её рисовал.
  --
  -- Хранимые w/h относятся к РАЗВЁРНУТОМУ виду и свёртку переживают
  -- нетронутыми: у рамки их задаёт рука через ручки растягивания.
  collapsed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Пины — векторные точки, верхний слой (Q13-Q15, Pin)
CREATE TABLE IF NOT EXISTS canvas_pins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Пин',
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0,
  size TEXT NOT NULL DEFAULT 'M',
  color TEXT NOT NULL DEFAULT '#2C3E50',
  shape TEXT NOT NULL DEFAULT 'circle',
  z_index INTEGER NOT NULL DEFAULT 1000,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_canvas_pins_board ON canvas_pins(board_id);

-- Нити — прямые линии между пинами, векторные (Q5, Q9, Pin)
CREATE TABLE IF NOT EXISTS canvas_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
  from_pin_id INTEGER NOT NULL REFERENCES canvas_pins(id) ON DELETE CASCADE,
  to_pin_id INTEGER NOT NULL REFERENCES canvas_pins(id) ON DELETE CASCADE,
  width REAL NOT NULL DEFAULT 2,
  color TEXT NOT NULL DEFAULT '#2C3E50',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  label TEXT NOT NULL DEFAULT '',
  UNIQUE(board_id, from_pin_id, to_pin_id)
);
 CREATE INDEX IF NOT EXISTS idx_canvas_threads_board ON canvas_threads(board_id);
CREATE INDEX IF NOT EXISTS idx_canvas_threads_pins ON canvas_threads(from_pin_id, to_pin_id);

-- Рераут-нода («Маршрут», блок узлового редактора): визуальный проход, рвущий
-- длинное реальное ребро на два сегмента (source→рераут, рераут→target).
-- Сам данных не заводит: настоящее ребро (переход/каст/исход/нить) остаётся
-- одно, а эта таблица хранит лишь ПАМЯТЬ ПРОХОДА — какие ноды рераут разводит
-- и какого вида ребро несёт. Позиция живёт в парной строке `canvas_nodes`
-- (`node_type='route'`, `node_id` = это id), как у пинов и стикеров.
-- `from_key`/`to_key` — ключи нод («scene:41», «being:12», «pin:3», «route:7»
-- для цепочки рераутов). `kind` — вид реального ребра, `role` — подроль разъёма
-- для cast (location/being/...) или пусто. Роль/цвет гнезда рераут перенимает
-- от ребра, поэтому конфликт ролей невозможен по построению: цепь несёт одну.
CREATE TABLE IF NOT EXISTS canvas_routes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id INTEGER NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
  from_key TEXT NOT NULL, -- вход рераута: ключ носителя (being:N / location:N / scene:N / ...)
  kind TEXT NOT NULL DEFAULT 'transition', -- переход: что это за связь
  role TEXT NOT NULL DEFAULT '', -- тип носителя: being | location | ...
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_canvas_routes_board ON canvas_routes(board_id);
-- Выходы рераута-хаба: N сцен, куда носитель передаётся. Каждый выход — это
-- связь «носитель in из from_key → сцена to_key» того же `kind`, что и рераут:
-- при подключении сервер реально регистрирует cast сцены (как если бы носитель
-- тянули на сцену напрямую).
CREATE TABLE IF NOT EXISTS canvas_route_outputs (
  route_id INTEGER NOT NULL REFERENCES canvas_routes(id) ON DELETE CASCADE,
  to_key TEXT NOT NULL, -- ключ выходной сцены (scene:N)
  role TEXT NOT NULL DEFAULT '', -- роль в этой сцене (plot_characters / loot / consequences / ...)
  PRIMARY KEY (route_id, to_key)
);

-- ─── Группы сеттингов ──────────────────────────────────────────────────────
--
-- Именованные контейнеры для визуальной группировки сеттингов на главной
-- странице. Сеттинг может входить в несколько групп; таб «Вне групп»
-- показывает только те, что ни в одну группу не вошли.
CREATE TABLE IF NOT EXISTS setting_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS setting_group_members (
  group_id INTEGER NOT NULL REFERENCES setting_groups(id) ON DELETE CASCADE,
  setting_id INTEGER NOT NULL REFERENCES settings(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, setting_id)
);

-- ─── Группы игроков ────────────────────────────────────────────────────────
--
-- Именованные контейнеры для визуальной группировки игроков на странице
-- списка. Игрок может входить в несколько групп; таб «Вне групп»
-- показывает только тех, ни в одну группу не вошедших.
CREATE TABLE IF NOT EXISTS player_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS player_group_members (
  group_id INTEGER NOT NULL REFERENCES player_groups(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, player_id)
);

-- ─── Группы кампаний ────────────────────────────────────────────────────────
--
-- Именованные контейнеры для визуальной группировки кампаний на странице
-- списка. Кампания может входить в несколько групп; таб «Вне групп»
-- показывает только те, ни в одну группу не вошедшие.
CREATE TABLE IF NOT EXISTS campaign_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS campaign_group_members (
  group_id INTEGER NOT NULL REFERENCES campaign_groups(id) ON DELETE CASCADE,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, campaign_id)
);

-- ─── Группы систем ────────────────────────────────────────────────────────
--
-- Именованные контейнеры для визуальной группировки систем на странице
-- списка. Система может входить в несколько групп; таб «Вне групп»
-- показывает только те, ни в одну группу не вошедшие.
CREATE TABLE IF NOT EXISTS system_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS system_group_members (
  group_id INTEGER NOT NULL REFERENCES system_groups(id) ON DELETE CASCADE,
  system_id INTEGER NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, system_id)
);

-- Журнал медленных запросов и ошибок клиента (docs/adr/0001, п. 6,
-- routes/clientJournal.ts). Пишет любая роль, читает мастер на «Здоровье».
-- Личные данные: кто, с какого устройства, что делал, — сид его вычищает.
-- Срезается сам: не старше 30 дней и не больше 2000 строк.
CREATE TABLE IF NOT EXISTS client_journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  occurred_at TEXT,             -- время на устройстве: запись могла копиться без сети
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  role TEXT,                    -- gm | player на момент записи
  kind TEXT NOT NULL,           -- slow | error
  screen TEXT NOT NULL DEFAULT '',   -- путь страницы, на которой случилось
  action TEXT NOT NULL DEFAULT '',   -- метод и путь запроса
  status INTEGER,               -- HTTP-статус; NULL — ответа не было (таймаут, сеть)
  duration_ms INTEGER,
  message TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_client_journal_created ON client_journal(created_at);

-- Архив: `archived_at IS NOT NULL` — единственный предикат списка Архива
-- (`/api/archive` делает 13× SELECT по нему). Без индекса — seq scan на
-- больших базах с сотнями существ. Частичный индекс именно под `IS NOT NULL`
-- (SQLite умеет `WHERE archived_at IS NOT NULL` partial index).
CREATE INDEX IF NOT EXISTS idx_systems_archived ON systems(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_settings_archived ON settings(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_campaigns_archived ON campaigns(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_players_archived ON players(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_characters_archived ON characters(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_archived ON sessions(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_resources_archived ON resources(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mastering_notes_archived ON mastering_notes(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_setting_locations_archived ON setting_locations(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_setting_beings_archived ON setting_beings(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_setting_communities_archived ON setting_communities(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_artifacts_archived ON artifacts(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_story_arcs_archived ON story_arcs(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_story_scenes_archived ON story_scenes(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_canvas_boards_archived ON canvas_boards(archived_at) WHERE archived_at IS NOT NULL;

-- Polymorphic PDF citations cannot use a foreign key to six entity kinds.
-- Remove their links when an entity is permanently deleted.
CREATE TRIGGER IF NOT EXISTS pdf_sources_delete_being AFTER DELETE ON setting_beings BEGIN
  DELETE FROM pdf_entity_sources WHERE target_kind = 'being' AND target_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS pdf_sources_delete_location AFTER DELETE ON setting_locations BEGIN
  DELETE FROM pdf_entity_sources WHERE target_kind = 'location' AND target_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS pdf_sources_delete_community AFTER DELETE ON setting_communities BEGIN
  DELETE FROM pdf_entity_sources WHERE target_kind = 'community' AND target_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS pdf_sources_delete_artifact AFTER DELETE ON artifacts BEGIN
  DELETE FROM pdf_entity_sources WHERE target_kind = 'artifact' AND target_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS pdf_sources_delete_entry AFTER DELETE ON compendium_entries BEGIN
  DELETE FROM pdf_entity_sources WHERE target_kind IN ('item', 'magic_item') AND target_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS web_sources_delete_being AFTER DELETE ON setting_beings BEGIN
  DELETE FROM web_entity_sources WHERE target_kind = 'being' AND target_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS web_sources_delete_location AFTER DELETE ON setting_locations BEGIN
  DELETE FROM web_entity_sources WHERE target_kind = 'location' AND target_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS web_sources_delete_community AFTER DELETE ON setting_communities BEGIN
  DELETE FROM web_entity_sources WHERE target_kind = 'community' AND target_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS web_sources_delete_artifact AFTER DELETE ON artifacts BEGIN
  DELETE FROM web_entity_sources WHERE target_kind = 'artifact' AND target_id = OLD.id;
END;


-- Общие оригиналы катсцен и независимые подборки/планы (тикет 02).
CREATE TABLE IF NOT EXISTS cutscenes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  document TEXT NOT NULL,
  saved_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE TABLE IF NOT EXISTS campaign_cutscenes (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  cutscene_id INTEGER NOT NULL REFERENCES cutscenes(id) ON DELETE RESTRICT,
  PRIMARY KEY (campaign_id, cutscene_id)
);
CREATE TABLE IF NOT EXISTS session_cutscenes (
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  cutscene_id INTEGER NOT NULL REFERENCES cutscenes(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (session_id, cutscene_id),
  UNIQUE (session_id, position)
);
CREATE INDEX IF NOT EXISTS idx_campaign_cutscenes_original ON campaign_cutscenes(cutscene_id);
CREATE INDEX IF NOT EXISTS idx_session_cutscenes_original ON session_cutscenes(cutscene_id);
CREATE INDEX IF NOT EXISTS idx_cutscenes_updated ON cutscenes(updated_at);
CREATE INDEX IF NOT EXISTS idx_cutscenes_archived ON cutscenes(archived_at);

-- Независимые файлы катсцен и учёт использования (тикет 03).
CREATE TABLE IF NOT EXISTS cutscene_media (
  id TEXT PRIMARY KEY,
  cutscene_id INTEGER NOT NULL REFERENCES cutscenes(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'audio')),
  file_path TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  duration_seconds REAL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'ready')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cutscene_media_original ON cutscene_media(cutscene_id);
CREATE TABLE IF NOT EXISTS cutscene_media_holds (
  holder_kind TEXT NOT NULL CHECK (holder_kind IN ('original', 'staging', 'snapshot', 'frame', 'music')),
  holder_key TEXT NOT NULL,
  media_id TEXT NOT NULL REFERENCES cutscene_media(id) ON DELETE RESTRICT,
  PRIMARY KEY (holder_kind, holder_key, media_id)
);
CREATE INDEX IF NOT EXISTS idx_cutscene_media_holds_file ON cutscene_media_holds(media_id);

-- Папки аудиотеки: удаление папки сохраняет звуки.

CREATE TABLE IF NOT EXISTS sound_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK (role IN ('background', 'ambient', 'weather', 'stinger')),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0)
);
CREATE TABLE IF NOT EXISTS sound_folder_items (
  resource_id INTEGER PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
  folder_id INTEGER NOT NULL REFERENCES sound_folders(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sound_folders_role ON sound_folders(role);
CREATE INDEX IF NOT EXISTS idx_sound_folder_items_folder ON sound_folder_items(folder_id);

-- Unified player display, including shows launched without a session.
CREATE TABLE IF NOT EXISTS player_display_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  snapshot TEXT,
  owner TEXT,
  transition TEXT,
  revision INTEGER NOT NULL DEFAULT 0
);

-- Persistent cutscene runs and retained audio (07).

CREATE TABLE IF NOT EXISTS cutscene_runs (
  run_id TEXT PRIMARY KEY,
  -- Provenance survives final deletion of an unused original; only active uses have an FK.
  cutscene_id INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'rehearsal')),
  launch_context TEXT NOT NULL,
  version TEXT NOT NULL,
  return_state TEXT NOT NULL,
  audio_scope TEXT NOT NULL CHECK (audio_scope IN ('music', 'all')),
  controller_id TEXT NOT NULL,
  checkpoint TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cutscene_runs_active ON cutscene_runs ((1)) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS cutscene_run_uses (
  run_id TEXT NOT NULL REFERENCES cutscene_runs(run_id) ON DELETE CASCADE,
  cutscene_id INTEGER NOT NULL REFERENCES cutscenes(id) ON DELETE RESTRICT,
  PRIMARY KEY (run_id, cutscene_id)
);
CREATE TABLE IF NOT EXISTS cutscene_music_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  run_id TEXT,
  audio TEXT,
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cutscene_music_uses (
  cutscene_id INTEGER PRIMARY KEY REFERENCES cutscenes(id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS cutscene_preview_state (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  cutscene_id INTEGER NOT NULL REFERENCES cutscenes(id) ON DELETE RESTRICT,
  state TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS cutscene_run_snapshot_immutable
BEFORE UPDATE OF cutscene_id, mode, launch_context, version, return_state, audio_scope, created_at ON cutscene_runs
BEGIN SELECT RAISE(ABORT, 'Cutscene run snapshot is immutable'); END;

-- Связи удаляемого события/сессии — в том числе при каскаде владельца.
CREATE TRIGGER IF NOT EXISTS chronicle_cleanup_campaign_event AFTER DELETE ON campaign_calendar_events
BEGIN
  DELETE FROM generic_links WHERE (from_type = 'campaign_event' AND from_id = OLD.id) OR (to_type = 'campaign_event' AND to_id = OLD.id);
  DELETE FROM entity_relations WHERE (from_type = 'campaign_event' AND from_id = OLD.id) OR (to_type = 'campaign_event' AND to_id = OLD.id);
END;
CREATE TRIGGER IF NOT EXISTS chronicle_cleanup_setting_event AFTER DELETE ON setting_calendar_events
BEGIN
  DELETE FROM generic_links WHERE (from_type = 'setting_event' AND from_id = OLD.id) OR (to_type = 'setting_event' AND to_id = OLD.id);
  DELETE FROM entity_relations WHERE (from_type = 'setting_event' AND from_id = OLD.id) OR (to_type = 'setting_event' AND to_id = OLD.id);
END;
CREATE TRIGGER IF NOT EXISTS chronicle_cleanup_session AFTER DELETE ON sessions
BEGIN
  DELETE FROM generic_links WHERE (from_type = 'session' AND from_id = OLD.id) OR (to_type = 'session' AND to_id = OLD.id);
  DELETE FROM entity_relations WHERE (from_type = 'session' AND from_id = OLD.id) OR (to_type = 'session' AND to_id = OLD.id);
END;

CREATE TABLE IF NOT EXISTS session_profiles (
  session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  document TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS session_numbers (
  session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  number INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS session_publications (
  session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  recap TEXT NOT NULL DEFAULT '',
  materials TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS media_workspaces (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  document TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS media_versions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_key TEXT NOT NULL,
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  PRIMARY KEY(user_id,card_key,version)
);
CREATE TABLE IF NOT EXISTS media_offline (
  resource_id INTEGER PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  digest TEXT NOT NULL,
  revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS media_operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS session_personal_notes (
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(session_id,user_id)
);

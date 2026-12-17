// Relationships found for a model's tables, from the keys the database
// declares and — asked for — from column names (customer_id, id_customer,
// fk_customer, CustomerID → the customer table's id/pk). Every one points from
// the many side to the one side, fact → dimension, and goes through the rules
// every set of joins keeps (utils/joinChecks.js): no loop, no second way
// between two tables, one join per pair. What does not pass is reported, not
// added. Names only: nothing here reads a row. Dates too: a calendar table
// (named so, or holding Date, Year and Month) is what every date column of
// the other tables points at — one calendar per model, shared by its facts.

const { joinTypeMismatch, typeFamily } = require('./joinTypes');
const { makesLoop, secondPath, joinedPair } = require('./joinChecks');

// Words that make a column a key: id, pk, fk, and the code / number /
// reference ways of naming one (code_client, num_facture, no_commande, ref_article).
const MARKERS = new Set(['id', 'pk', 'fk', 'code', 'num', 'numero', 'no', 'nr', 'ref']);
// What a code names that is no thing of the model: code_postal, zip_code, area_code.
const NOT_KEYS = new Set(['postal', 'zip', 'post', 'area', 'error', 'http', 'response', 'return']);

// A marker glued to the name, in a column of one piece ("idclient",
// "CLIENTID", "codeclient", "numfacture", "CLIENTREF"): what it names, or
// null. Ordinary words that only look so are left out: valid, paid, liquid,
// android, identity, number, reference, refund, barcode…
const GLUED = [
  { re: /^(?:id|pk|fk)([a-z]{3,})$/, deny: /^(?:ident|idea|idle|idol|idiom|idem)/ },
  { re: /^([a-z]{3,})(?:id|pk|fk)$/, deny: /(?:oid|aid)$|^(?:valid|invalid|liquid|solid|hybrid|rapid|fluid|humid|avoid|acid|rigid|vivid|timid|cupid|stupid|lucid|pyramid|squid|grid|void)$/ },
  { re: /^(?:code|numero|num|ref)([a-z]{4,})$/, deny: /^(?:codecs?$|codename|numbers?$|numeric|numeral|numeros?$|refer|refund|refresh|refill|reform|refle|refus|refine|refug|refrain|refri)/ },
  { re: /^([a-z]{3,})(?:code|numero|num|ref)$/, deny: /^(?:bar|zip|post|area|qr|err|status|http|response|return|unicode|encode|decode|source)/ },
];
function gluedKey(word) {
  for (const { re, deny } of GLUED) {
    const m = re.exec(word);
    if (m && !deny.test(word)) return m[1];
  }
  return null;
}
// Codes that identify a thing by themselves: `sku` in a stock file and in its
// reorder thresholds is the product (Karim's two files did not join).
const IDENTIFIERS = new Set(['sku', 'ean', 'gtin', 'upc', 'isbn', 'siren', 'siret', 'iban', 'imei', 'vin']);
const TABLE_AFFIXES = /^(dim|fact|fct|tbl)_|_(dim|fact|fct)$/g;

// "CustomerID" → ['customer', 'id']; "fk_customer_id" → ['fk', 'customer', 'id'].
const words = (name) => String(name)
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .toLowerCase()
  .split(/[^a-z0-9]+/)
  .filter(Boolean);

const singular = (w) => {
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(w)) return w;
  if (w.endsWith('s') && w.length > 3) return w.slice(0, -1);
  return w;
};

// What a table is about: "sales.dim_customers" → "customer". A table of a
// file linked to the model ("ventes__dim_customers") is about the same thing.
function tableBase(table) {
  const bare = String(table).split('.').pop().split('__').pop().toLowerCase().replace(TABLE_AFFIXES, '');
  const ws = words(bare);
  if (!ws.length) return '';
  ws[ws.length - 1] = singular(ws[ws.length - 1]);
  return ws.join('_');
}

// A key column and what it names: "customer_id" → { base: 'customer' };
// "id" → { base: '' }; "amount" → null. A name written in one piece counts
// when its marker is plain (idclient, CLIENTID, codeclient: gluedKey) or when
// what is left names a table (`bases`: noclient next to a clients table —
// "no" glued is too often a word of its own: nombre, note, normal).
function keyOf(column, bases) {
  const ws = words(column);
  if (!ws.length) return null;
  if (ws.some((w) => MARKERS.has(w))) {
    const rest = ws.filter((w) => !MARKERS.has(w));
    if (rest.length) rest[rest.length - 1] = singular(rest[rest.length - 1]);
    if (rest.some((w) => NOT_KEYS.has(w))) return null;
    return { base: rest.join('_') };
  }
  if (ws.length === 1 && IDENTIFIERS.has(ws[0])) return { base: ws[0] };
  // A column named as a table is about ("client" next to a clients file) is
  // its key: Léa's activities and her clients' fees did not join.
  if (ws.length === 1 && bases.has(singular(ws[0]))) return { base: singular(ws[0]) };
  if (ws.length === 1) {
    const m = /^(id|pk|fk|code|numero|num|ref|no|nr)?(.+?)(id|pk|fk|code|numero|num|ref|no|nr)?$/.exec(ws[0]);
    if (m && (m[1] || m[3]) && bases.has(singular(m[2]))) return { base: singular(m[2]) };
    const glued = gluedKey(ws[0]);
    if (glued && !NOT_KEYS.has(glued)) return { base: singular(glued) };
  }
  return null;
}

const CALENDAR_BASES = new Set(['calendar', 'calendrier', 'date', 'time', 'day', 'period']);
const isDateWord = (w) => w === 'date' || w === 'day' || w === 'jour';
// A column holding a date, by its name: Date, EcritureDate, order_date, day
// — not a key that names one (date_key, day_id).
const dateColumn = (c) => { const ws = words(c); return ws.some(isDateWord) && !ws.some((w) => MARKERS.has(w) || w === 'key'); };

// The model's calendar table and its key, or null: a table named as one that
// has a date column, or one carrying Date, Year and Month (what the import
// of books and a file's `calendar` step write). The first found; exact
// `date` is the key when there is one.
function calendarTableOf(tables, columns) {
  for (const t of tables) {
    const cols = columns[t] || [];
    const lower = new Set(cols.map((c) => String(c).toLowerCase()));
    const named = CALENDAR_BASES.has(tableBase(t));
    const shaped = lower.has('date') && lower.has('year') && lower.has('month');
    if (!named && !shaped) continue;
    const key = cols.find((c) => String(c).toLowerCase() === 'date') || cols.find(dateColumn);
    if (key) return { table: t, column: key };
  }
  return null;
}

const join = (from, fromColumn, to, toColumn, reason) => ({
  from_table: from, from_column: fromColumn, to_table: to, to_column: toColumn,
  cardinality: { from: '*', to: '1' }, reason,
});

// The column of `table` another one points at with `column`: the same name,
// else its id / pk, else a key naming the table itself.
function targetColumn(table, column, columns, bases) {
  const cols = columns[table] || [];
  if (cols.includes(column)) return column;
  const plain = cols.find((c) => { const ws = words(c); return ws.length === 1 && MARKERS.has(ws[0]); });
  if (plain) return plain;
  return cols.find((c) => { const k = keyOf(c, bases); return k && k.base === tableBase(table); }) || null;
}

// A table named by a noun and its qualifier ("agences_bancaires": the
// branches) is also about its first word, when that is its first column: the
// requests' "agence" did not join Crédit Ardent's branches; or its key
// (tickets_caisse opens on ticket_id: Maison Gaspard's lines found no ticket).
// Never a table whose first column says otherwise (customer_orders opens on
// an order id).
function headBase(table, columns) {
  const ws = words(String(table).split('.').pop().split('__').pop().toLowerCase().replace(TABLE_AFFIXES, ''));
  const first = (columns[table] || [])[0];
  if (ws.length < 2 || !first) return null;
  const head = singular(ws[0]);
  const col = words(first);
  if (col.length === 1) return singular(col[0]) === head ? head : null;
  const key = keyOf(first, new Set([head]));
  return key && key.base === head ? head : null;
}

function byNames(tables, columns) {
  const bases = new Set(tables.map(tableBase));
  const byBase = new Map();
  for (const t of tables) {
    const b = tableBase(t);
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(t);
  }
  for (const t of tables) {
    const head = headBase(t, columns);
    if (!head || bases.has(head)) continue;
    bases.add(head);
    byBase.set(head, [t]);
  }
  const references = [];
  const shared = [];
  for (const a of tables) {
    for (const c of columns[a] || []) {
      const key = keyOf(c, bases);
      if (!key) continue;
      // A key naming a table points at it — never at itself.
      if (key.base && key.base !== tableBase(a)) {
        for (const b of byBase.get(key.base) || []) {
          if (b === a) continue;
          const to = targetColumn(b, c, columns, bases);
          if (to) references.push(join(a, c, b, to, 'names'));
        }
      }
      // The same key column (naming something: never a bare id) in two tables,
      // naming none of them: which way it points is left to the roles.
      for (const b of tables) {
        if (key.base && b !== a && a < b && (columns[b] || []).includes(c) && !byBase.has(key.base)) shared.push({ a, b, column: c });
      }
    }
  }
  // Dates: the first date column of each other table points at the calendar
  // (exact `date` first; a second date column of the same table is left
  // out — one join per pair).
  const calendar = calendarTableOf(tables, columns);
  if (calendar) {
    for (const a of tables) {
      if (a === calendar.table) continue;
      const cols = columns[a] || [];
      const c = cols.find((x) => String(x).toLowerCase() === 'date') || cols.find(dateColumn);
      if (c) references.push(join(a, c, calendar.table, calendar.column, 'date'));
    }
  }
  return { references, shared };
}

// ─── The same name, and nothing more ───
// Asked for (Jonathan): a column of the same name in two tables, even when the
// name does not read as a key (store, region, product). Many such pairs are
// no join at all — a measure, a label, a status, a timestamp repeated in every
// table — so these come last, after the keys and the calendar, and only:
//   · names that are no figure, text, flag or time (PLAIN_NOT_KEYS);
//   · columns that could hold a key: text or a whole number, never a decimal,
//     a date or a boolean, when the database says the type;
//   · a name shared by two tables, or by more when one of them lists it first
//     (a dimension's key): repeated everywhere and led by none, it is an
//     attribute (country in every table);
//   · with a side to point at: the roles, the table that lists it first, else
//     the narrower table (a lookup has fewer columns than what refers to it);
//   · never at a table holding figures (amount, quantity, price…): that is a
//     table of facts, and pointing at it would repeat its rows (sales and
//     customer_orders both carry a customer: neither lists the customers).
// Then the rules every join keeps — one per pair, no loop, no second path.
const PLAIN_NOT_KEYS = new Set([
  'amount', 'amt', 'montant', 'qty', 'quantity', 'quantite', 'price', 'prix', 'cost', 'cout', 'total', 'sum', 'somme',
  'value', 'valeur', 'count', 'nb', 'nombre', 'rate', 'taux', 'percent', 'pct', 'ratio', 'margin', 'marge', 'revenue',
  'sales', 'discount', 'remise', 'tax', 'tva', 'vat', 'weight', 'poids', 'score', 'rank', 'avg', 'min', 'max',
  'status', 'statut', 'state', 'etat', 'type', 'flag', 'comment', 'commentaire', 'note', 'notes', 'description', 'desc',
  'label', 'libelle', 'name', 'nom', 'title', 'titre', 'created', 'updated', 'modified', 'deleted', 'inserted',
  'timestamp', 'time', 'hour', 'heure', 'year', 'month', 'week', 'quarter', 'annee', 'mois', 'semaine', 'trimestre',
  'version', 'active', 'enabled', 'url', 'email', 'mail', 'phone', 'tel', 'telephone', 'address', 'adresse', 'street',
  'rue', 'lat', 'latitude', 'lon', 'lng', 'longitude', 'age', 'size', 'taille', 'color', 'couleur', 'currency', 'devise',
  'unit', 'unite', 'balance', 'solde', 'debit', 'credit', 'duration', 'duree', 'percentage', 'level', 'niveau',
]);
// Figures: a table holding one records facts — never the side a join looks up.
const FIGURES = new Set(['amount', 'amt', 'montant', 'qty', 'quantity', 'quantite', 'price', 'prix', 'cost', 'cout',
  'total', 'revenue', 'sales', 'discount', 'remise', 'tax', 'tva', 'vat', 'margin', 'marge', 'balance', 'solde', 'debit', 'credit']);
const holdsFigures = (cols) => (cols || []).some((c) => words(c).some((w) => FIGURES.has(w)));
const FLAG_PREFIX = /^(is|has|can|should|was|est|a)$/;
// A type that never holds a key: a decimal, a float, money, a boolean.
const NOT_KEY_TYPE = /^(numeric|decimal|real|float|double|money|smallmoney|bignumeric|bool)/i;

function plainColumn(column, type) {
  const ws = words(column);
  if (!ws.length || (ws.length === 1 && MARKERS.has(ws[0]))) return false;
  if (ws.some((w) => PLAIN_NOT_KEYS.has(w)) || FLAG_PREFIX.test(ws[0]) || dateColumn(column)) return false;
  if (type) {
    const family = typeFamily(type);
    if (family === 'date' || NOT_KEY_TYPE.test(String(type).trim())) return false;
  }
  return true;
}

// Pairs of tables sharing a column by name only (keyOf found no key in it).
function sameNames(tables, columns, types, bases) {
  const holders = new Map(); // column → tables
  for (const t of tables) {
    for (const c of columns[t] || []) {
      if (keyOf(c, bases) || !plainColumn(c, types[t]?.[c])) continue;
      if (!holders.has(c)) holders.set(c, []);
      holders.get(c).push(t);
    }
  }
  const pairs = [];
  for (const [column, ts] of holders) {
    if (ts.length < 2) continue;
    const leaders = ts.filter((t) => (columns[t] || [])[0] === column);
    if (ts.length > 2 && leaders.length !== 1) continue;
    if (leaders.length === 1) {
      for (const t of ts) if (t !== leaders[0]) pairs.push({ a: t, b: leaders[0], column });
    } else pairs.push({ a: ts[0], b: ts[1], column });
  }
  return pairs;
}

// A table that only receives joins describes things (dimension); one that only
// points at others records events (fact); one that does both is a dimension of
// a snowflake. Only for the tables that have no role yet.
function inferRoles(tables, joins, roles) {
  const inferred = {};
  for (const t of tables) {
    if (roles[t]) continue;
    const out = joins.some((j) => j.from_table === t);
    const into = joins.some((j) => j.to_table === t);
    if (into) inferred[t] = 'dimension';
    else if (out) inferred[t] = 'fact';
  }
  return inferred;
}

function detectRelationships({ tables, columns = {}, foreignKeys = [], joins = [], roles = {}, byName = false, types = {} }) {
  const inModel = new Set(tables);
  const hasColumn = (t, c) => !columns[t] || columns[t].includes(c);
  const candidates = foreignKeys
    .filter((k) => inModel.has(k.table) && inModel.has(k.refTable) && hasColumn(k.table, k.column) && hasColumn(k.refTable, k.refColumn))
    .map((k) => join(k.table, k.column, k.refTable, k.refColumn, 'foreign key'));

  let found = { references: [], shared: [] };
  let plain = [];
  if (byName) {
    found = byNames(tables, columns);
    candidates.push(...found.references);
    plain = sameNames(tables, columns, types, new Set(tables.map(tableBase)));
  }

  const inferred = byName ? inferRoles(tables, [...joins, ...candidates], roles) : {};
  const role = (t) => roles[t] || inferred[t];
  // A table listing things starts with their key: with no role to go by, the
  // table whose first column is the shared key is the dimension.
  const leads = (t, c) => (columns[t] || [])[0] === c;
  const lookup = (fact, dim, c) => leads(dim, c) && !leads(fact, c) && role(fact) !== 'dimension' && role(dim) !== 'fact';
  for (const { a, b, column } of found.shared) {
    let pair = null;
    if (role(a) === 'fact' && role(b) === 'dimension') pair = [a, b];
    else if (role(b) === 'fact' && role(a) === 'dimension') pair = [b, a];
    else if (lookup(a, b, column)) pair = [a, b];
    else if (lookup(b, a, column)) pair = [b, a];
    if (!pair) continue;
    candidates.push(join(pair[0], column, pair[1], column, 'names'));
    if (!role(pair[0])) inferred[pair[0]] = 'fact';
    if (!role(pair[1])) inferred[pair[1]] = 'dimension';
  }
  // The same name only, last: a key found above takes the pair first.
  const width = (t) => (columns[t] || []).length;
  const plainSkipped = [];
  for (const { a, b, column } of plain) {
    let pair = null;
    if (role(a) === 'fact' && role(b) !== 'fact') pair = [a, b];
    else if (role(b) === 'fact' && role(a) !== 'fact') pair = [b, a];
    else if (role(a) === 'dimension' && role(b) !== 'dimension') pair = [b, a];
    else if (role(b) === 'dimension' && role(a) !== 'dimension') pair = [a, b];
    else if (leads(b, column) && !leads(a, column)) pair = [a, b];
    else if (leads(a, column) && !leads(b, column)) pair = [b, a];
    else if (width(a) !== width(b)) pair = width(a) > width(b) ? [a, b] : [b, a];
    if (pair && holdsFigures(columns[pair[1]])) {
      plainSkipped.push({ ...join(pair[0], column, pair[1], column, 'same name'), why: `${pair[1]} holds figures: a table of facts, not a list to look ${column} up in` });
      continue;
    }
    if (!pair) {
      plainSkipped.push({ ...join(a, column, b, column, 'same name'), why: 'the same name in both tables, but nothing says which one lists its values' });
      continue;
    }
    candidates.push(join(pair[0], column, pair[1], column, 'same name'));
  }

  const current = [...joins];
  const added = [];
  const skipped = [...plainSkipped];
  for (const cand of candidates) {
    const skip = (why) => skipped.push({ ...cand, why });
    if (cand.from_table === cand.to_table) continue;
    if (joinedPair(current, cand.from_table, cand.to_table)) continue;
    // A number matched with text fails in the report, not here: a region code
    // of 10 was offered against a code of N (the names agreed).
    const mismatch = joinTypeMismatch(types[cand.from_table]?.[cand.from_column], types[cand.to_table]?.[cand.to_column]);
    if (mismatch) { skip(`it would match a ${mismatch.from} column with a ${mismatch.to} column`); continue; }
    // A fact on the one side would repeat every row of what points at it.
    if (role(cand.to_table) === 'fact') { skip('it would point at a fact table'); continue; }
    if (makesLoop(current, cand)) { skip('it would make a loop of relations'); continue; }
    if (secondPath([...current, cand])) { skip('it would open a second path between two tables'); continue; }
    current.push(cand);
    added.push(cand);
    // A table joined by its name only gets the role its side gives it.
    if (cand.reason === 'same name') {
      if (!role(cand.from_table)) inferred[cand.from_table] = 'fact';
      if (!role(cand.to_table)) inferred[cand.to_table] = 'dimension';
    }
  }

  // Roles are only proposed for the tables the added joins actually touch.
  const touched = new Set(added.flatMap((j) => [j.from_table, j.to_table]));
  const proposedRoles = Object.fromEntries(Object.entries(inferred).filter(([t]) => touched.has(t)));
  return { joins: added, roles: proposedRoles, skipped };
}

module.exports = { detectRelationships, calendarTableOf, tableBase, keyOf, plainColumn };

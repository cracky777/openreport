import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../utils/api';
import { toast } from '../Toast/toast';
import { handOver, DESCRIBE_MAX_AGE_MS } from '../../utils/assistantHandoff';
import { TbLock, TbUpload, TbCircleCheck, TbAlertCircle } from 'react-icons/tb';
import FileImportDialog from '../FileImportDialog/FileImportDialog';
import { FILE_IMPORT_ACCEPT } from '../../utils/sourceFiles';
import ConnectorIcon from '../AppShell/ConnectorIcon';
import { missingRequired, missingMessage } from '../../utils/datasourceRequired';
import SqlTablesEditor from './SqlTablesEditor';
import { sqlTableProblem } from '../../utils/sqlTables';

const _hs0 = { display: 'flex', gap: 12 };
const _hs1 = { flex: 1 };
const _hs2 = { width: 100 };
const _hs3 = { display: 'flex', gap: 12 };
const _hs4 = { flex: 1 };
const _hs5 = { flex: 1 };
const _hs6 = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)' };
const _hs7 = { display: 'flex', gap: 8, justifyContent: 'flex-end' };
const _hs8 = { display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 4, fontWeight: 500 };

// `family` regroupe ce que l'utilisateur perçoit comme un même moteur, pas ce
// qu'un juriste appellerait un éditeur : Azure PostgreSQL est du PostgreSQL
// hébergé, il se cherche à côté de lui et non dans un rayon Microsoft. L'ordre
// de la liste est l'ordre des familles.
// « File » n'est pas un moteur : c'est l'import de fichier (CSV, Excel,
// Parquet, JSON…), rangé ici parce que c'est là qu'on cherche comment amener
// des données. Le choisir ouvre l'import habituel, jamais un formulaire de
// connexion ; il n'existe pas en édition d'une source.
const DB_TYPES = [
  { value: 'file', label: 'File', family: 'file', defaultPort: 0, noHost: true },
  { value: 'postgres', label: 'PostgreSQL', family: 'postgres', defaultPort: 5432 },
  { value: 'azure_postgres', label: 'Azure PostgreSQL', family: 'postgres', defaultPort: 5432 },
  { value: 'redshift', label: 'Redshift', family: 'postgres', defaultPort: 5439 },
  { value: 'mysql', label: 'MySQL', family: 'mysql', defaultPort: 3306 },
  { value: 'oracle', label: 'Oracle', family: 'oracle', defaultPort: 1521 },
  { value: 'azure_sql', label: 'Azure SQL', family: 'sqlserver', defaultPort: 1433 },
  { value: 'mssql', label: 'SQL Server', family: 'sqlserver', defaultPort: 1433 },
  { value: 'bigquery', label: 'BigQuery', family: 'cloud', defaultPort: 0, noHost: true },
  { value: 'snowflake', label: 'Snowflake', family: 'cloud', defaultPort: 0, noHost: true },
  { value: 'databricks', label: 'Databricks', family: 'cloud', defaultPort: 443 },
  { value: 'clickhouse', label: 'ClickHouse', family: 'olap', defaultPort: 8123 },
  { value: 'duckdb', label: 'DuckDB', family: 'olap', defaultPort: 0, noHost: true },
];
const FAMILY_ORDER = ['file', 'postgres', 'mysql', 'oracle', 'sqlserver', 'cloud', 'olap'];

// Moteurs dont le certificat peut légitimement ne pas être vérifiable.
// BigQuery et DuckDB n'ont pas de socket TLS à nous : l'un passe par le SDK
// Google, l'autre est un fichier local.
const SELF_SIGNED_OPT_OUT = new Set(['postgres', 'azure_postgres', 'redshift', 'mysql', 'mssql', 'azure_sql']);
const NO_SSL_OPTION = new Set(['postgres', 'mysql']);

// Connecteurs écrits mais jamais exécutés contre le moteur qu'ils visent. Le
// serveur fait foi (utils/connectorStatus) ; cette copie ne sert qu'à verrouiller
// avant que sa réponse arrive.
const PREVIEW_DEFAULT = ['redshift', 'mssql', 'snowflake', 'clickhouse', 'databricks', 'oracle'];
const PREVIEW_HINT = 'Preview connector — written and unit-tested, but never run against a real engine. '
  + 'An operator can enable it with OPENREPORT_PREVIEW_CONNECTORS.';

// « Azure PostgreSQL », le libellé le plus long, tient tout juste à cette
// largeur avec son logo et son cadenas.
const typeGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))', gap: 6 };
const typeCardStyle = {
  display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', borderRadius: 5,
  border: '1px solid var(--border-default)', background: 'var(--bg-panel)',
  color: 'var(--text-primary)',
  cursor: 'pointer', font: 'inherit', fontSize: 12, textAlign: 'left', width: '100%',
};
const typeCardSelected = { borderColor: 'var(--accent-primary)', boxShadow: '0 0 0 1px var(--accent-primary)' };
// Pas d'opacité globale : elle délaverait aussi le fond de la carte, et sur le
// thème sombre le libellé tomberait sous le seuil de lisibilité. Chaque couleur
// est nommée, donc chaque thème garde son contraste.
//
// Le fond est `--bg-app`, seule surface plus SOMBRE que le panneau dans les deux
// thèmes : `--bg-subtle` recule bien en clair mais éclaircit en sombre, où les
// cartes verrouillées se mettaient à ressortir au lieu de s'effacer. Et le
// libellé reste en `--text-muted` : c'est le fond creusé, l'icône éteinte et le
// cadenas qui disent « indisponible », pas un texte qu'on ne peut plus lire —
// `--text-disabled` y tombait à 2,3:1.
const typeCardLocked = {
  cursor: 'not-allowed', background: 'var(--bg-app)',
  borderColor: 'var(--border-subtle)', color: 'var(--text-muted)',
};
const typeCardLabel = { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
// Un badge « PREVIEW » mangeait 44 px de la carte, soit plus que le libellé
// lui-même une fois les cartes réduites. Le cadenas dit la même chose en onze,
// et l'infobulle comme la note sous la grille portent la phrase entière.
const previewLock = { display: 'inline-flex', alignItems: 'center', color: 'var(--text-disabled)', flexShrink: 0 };
const previewNote = { marginTop: 6, fontSize: 12, lineHeight: 1.45, color: 'var(--text-secondary)' };

const blankForm = {
  name: '',
  dbType: 'postgres',
  host: 'localhost',
  port: 5432,
  dbName: '',
  dbUser: '',
  dbPassword: '',
  extraConfig: {},
};

/**
 * Reusable datasource create/edit form. Used inline on the Datasources page
 * and as a modal popup from the Dashboard "+ New Report → Database" flow.
 *
 * Props:
 *   - editingId: when set, PUT /datasources/:id instead of POST
 *   - initialValues: prefill the form (used for edit)
 *   - onSaved({ datasource, isNew }): called after a successful save
 *   - onCancel(): called when the user clicks Cancel
 *   - defaultType: the type a NEW source starts on ('file' where any data will
 *     do — Data Sources; a database where the user asked to connect one)
 */
// `workspaceId`: where a NEW source lands (the workspace open on the page).
export default function DatasourceForm({ editingId = null, initialValues = null, onSaved, onCancel, workspaceId = null, defaultType = 'postgres' }) {
  const [form, setForm] = useState(initialValues || { ...blankForm, dbType: defaultType });
  // Quels connecteurs ce déploiement refuse. La liste vient du serveur, pas
  // d'une constante du client : un opérateur peut lever le garde-fou avec
  // OPENREPORT_PREVIEW_CONNECTORS, et l'écran doit alors le refléter. Tant que
  // la réponse n'est pas là, on verrouille — le contraire proposerait un
  // connecteur que l'enregistrement rejetterait ensuite.
  const [unavailable, setUnavailable] = useState(() => new Set(PREVIEW_DEFAULT));
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saving, setSaving] = useState(false);
  // The required fields left empty at the last Save, by label: Save used to
  // stop on them without a word, and looked broken.
  const [missing, setMissing] = useState([]);
  // DuckDB is a file, not a server: the form takes the file itself (DuckDB or
  // SQLite) and hands it to the import pipeline, which copies every table into
  // a managed DuckDB database. A path typed by hand would name a file on the
  // server, which is exactly what the server refuses.
  const [dbFile, setDbFile] = useState(null);
  const isFileSource = form.dbType === 'duckdb';

  useEffect(() => {
    let alive = true;
    api.get('/datasources/connectors')
      .then((res) => { if (alive) setUnavailable(new Set(res.data?.unavailable || [])); })
      .catch(() => { /* on garde le verrouillage par défaut */ });
    return () => { alive = false; };
  }, []);

  // Ce qu'on peut brancher passe devant ce qu'on ne peut pas — un écran dont la
  // moitié est inerte se lit mal si l'inerte est intercalé. À l'intérieur de
  // chaque moitié, les familles restent groupées. Recalculé et non figé : le
  // serveur peut ouvrir une préversion, et la carte doit alors remonter.
  const orderedTypes = useMemo(() => {
    const rank = (t) => [
      unavailable.has(t.value) ? 1 : 0,
      FAMILY_ORDER.indexOf(t.family),
      DB_TYPES.indexOf(t),
    ];
    return DB_TYPES.filter((t) => t.value !== 'file' || !editingId).sort((a, b) => {
      const ra = rank(a); const rb = rank(b);
      for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
      return 0;
    });
  }, [unavailable, editingId]);

  const updateForm = (key, value) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'dbType') {
        const dbType = DB_TYPES.find((t) => t.value === value);
        next.port = dbType?.defaultPort || 5432;
      }
      return next;
    });
    setTestResult(null);
    setMissing([]);
  };

  const handleTest = async () => {
    const empty = missingRequired(form, { isFileSource, forTest: true });
    if (empty.length) {
      setMissing(empty);
      setTestResult({ success: false, title: 'Some required fields are empty', message: missingMessage(empty, 'test the connection') });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.post('/datasources/test', form);
      setTestResult(res.data?.success
        ? { success: true, title: 'Connection successful', message: 'OpenReport reached the database with these settings. You can save it.' }
        : { success: false, title: 'Connection failed', message: res.data?.message || 'The database did not answer.' });
    } catch (err) {
      setTestResult({ success: false, title: 'Connection failed', message: err.response?.data?.message || err.response?.data?.error || 'The server could not test this connection.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    const empty = missingRequired(form, { isFileSource });
    if (empty.length) {
      setMissing(empty);
      setTestResult({ success: false, title: 'Some required fields are empty', message: missingMessage(empty, 'save') });
      return;
    }
    const sqlIssue = !isFileSource && (form.sqlTables || []).map((t) => [t, sqlTableProblem(t, form.sqlTables)]).find(([, why]) => why);
    if (sqlIssue) {
      setTestResult({ success: false, title: 'A SQL table cannot be saved', message: `${sqlIssue[0].name || 'A SQL table'}: ${sqlIssue[1]}` });
      return;
    }
    if (isFileSource && !dbFile && !editingId) {
      setTestResult({ success: false, title: 'No database file', message: 'Pick a database file (.duckdb, .db, .sqlite).' });
      return;
    }
    setSaving(true);
    try {
      if (isFileSource && dbFile) {
        // Same endpoints as "Import file": a new source, or the same source
        // refreshed in place so the models built on it survive.
        const formData = new FormData();
        formData.append('file', dbFile);
        formData.append('name', form.name);
        if (!editingId && workspaceId) formData.append('workspaceId', workspaceId);
        const headers = { 'Content-Type': 'multipart/form-data' };
        const res = editingId
          ? await api.put(`/upload/${editingId}`, formData, { headers })
          : await api.post('/upload', formData, { headers });
        toast(`Data source “${form.name.trim()}” ${editingId ? 'updated' : 'saved'}`, 'success');
        onSaved?.({ datasource: res.data?.datasource, isNew: !editingId });
      } else if (editingId) {
        const res = await api.put(`/datasources/${editingId}`, form);
        toast(`Connection “${form.name.trim()}” updated`, 'success');
        onSaved?.({ datasource: res.data?.datasource || { id: editingId, ...form }, isNew: false });
      } else {
        const res = await api.post('/datasources', workspaceId ? { ...form, workspaceId } : form);
        toast(`Connection “${form.name.trim()}” saved`, 'success');
        onSaved?.({ datasource: res.data?.datasource, isNew: true });
      }
    } catch (err) {
      console.error(err);
      setTestResult({ success: false, title: 'Save failed', message: err.response?.data?.error || 'The connection could not be saved.' });
    } finally {
      setSaving(false);
    }
  };

  const dbTypeMeta = DB_TYPES.find((t) => t.value === form.dbType);

  const typeField = (
      <Field label="Type">
        {/* Une grille plutôt qu'un <select> : un <option> ne sait pas porter
            d'icône, et c'est le logo qu'on reconnaît avant le libellé. Elle
            porte aussi l'état « préversion », qu'une liste déroulante ne
            pourrait qu'écrire entre parenthèses. */}
        <div style={typeGridStyle} role="radiogroup" aria-label="Database type">
          {orderedTypes.map((t) => {
            const locked = unavailable.has(t.value);
            const selected = form.dbType === t.value;
            return (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={locked}
                title={locked ? PREVIEW_HINT : t.label}
                onClick={() => !locked && updateForm('dbType', t.value)}
                style={{
                  ...typeCardStyle,
                  ...(selected ? typeCardSelected : null),
                  ...(locked ? typeCardLocked : null),
                }}
              >
                <ConnectorIcon dbType={t.value} size={16} muted={locked} />
                <span style={typeCardLabel}>{t.label}</span>
                {locked && <TbLock size={11} style={previewLock} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        {[...unavailable].includes(form.dbType) && (
          <div style={previewNote}>{PREVIEW_HINT}</div>
        )}
      </Field>
  );

  // A file is imported, not connected: the import dialog takes it from here,
  // and what it creates comes back to the caller as any new source does.
  if (form.dbType === 'file') {
    return (
      <div>
        {typeField}
        <FileStep workspaceId={workspaceId} onCancel={onCancel}
          onImported={(datasource) => onSaved?.({ datasource, isNew: true })} />
      </div>
    );
  }

  return (
    <div>
      <Field label="Name" required invalid={missing.includes('Name')}>
        <input style={inputStyle} value={form.name} onChange={(e) => updateForm('name', e.target.value)} placeholder="My database" />
      </Field>

      {typeField}

      {/* Standard DB fields */}
      {!dbTypeMeta?.noHost && (
        <>
          <div style={_hs0}>
            <Field label="Host" style={_hs1} required invalid={missing.includes('Host')}>
              <input style={inputStyle} value={form.host} onChange={(e) => updateForm('host', e.target.value)} />
            </Field>
            <Field label="Port" style={_hs2}>
              <input style={inputStyle} type="number" value={form.port} onChange={(e) => updateForm('port', parseInt(e.target.value))} />
            </Field>
          </div>
          {/* Oracle names it Service name, in its own section below. */}
          {form.dbType !== 'oracle' && (
            <Field label="Database name" required invalid={missing.includes('Database name')}>
              <input style={inputStyle} value={form.dbName} onChange={(e) => updateForm('dbName', e.target.value)} />
            </Field>
          )}
          <div style={_hs3}>
            <Field label="User" style={_hs4}>
              <input style={inputStyle} value={form.dbUser} onChange={(e) => updateForm('dbUser', e.target.value)} />
            </Field>
            <Field label="Password" style={_hs5}>
              <input style={inputStyle} type="password" value={form.dbPassword}
                onChange={(e) => updateForm('dbPassword', e.target.value)}
                placeholder={editingId ? 'Leave blank to keep existing' : ''} />
            </Field>
          </div>
        </>
      )}

      {/* TLS verification is on by default; let a server with a self-signed or
          internal-CA cert opt out. Redshift needs it for older clusters, whose
          certificate chains to the Redshift CA bundle rather than to a root
          Node already trusts; an on-prem SQL Server needs it because its
          default certificate is self-signed. The connection stays encrypted
          either way — only the certificate check is waived. */}
      {SELF_SIGNED_OPT_OUT.has(form.dbType) && (
        <Field label="SSL">
          <label style={_hs6}>
            <input type="checkbox"
              checked={!!form.extraConfig?.allowSelfSignedCert}
              onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, allowSelfSignedCert: e.target.checked })} />
            Allow self-signed certificate (skip TLS verification)
          </label>
          {/* A server without TLS refuses an encrypted connection: a local
              PostgreSQL, a MariaDB as installed. Off by default. */}
          {NO_SSL_OPTION.has(form.dbType) && (
            <label style={_hs6}>
              <input type="checkbox"
                checked={!!form.extraConfig?.disableSsl}
                onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, disableSsl: e.target.checked })} />
              Unencrypted connection (the server has no SSL) — only on a network you trust
            </label>
          )}
        </Field>
      )}

      {/* BigQuery fields */}
      {form.dbType === 'bigquery' && (
        <>
          <Field label="Project ID" required invalid={missing.includes('Project ID')}>
            <input style={inputStyle} value={form.dbName} onChange={(e) => updateForm('dbName', e.target.value)} placeholder="my-gcp-project" />
          </Field>
          <Field label="Dataset">
            {/* A dataset in another project is written `project.dataset` — the
                Project ID above still pays for the queries. That is how a
                public dataset is read (bigquery-public-data.thelook_ecommerce). */}
            <input style={inputStyle} value={form.extraConfig?.dataset || ''} onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, dataset: e.target.value })} placeholder="my_dataset — or other-project.their_dataset" />
          </Field>
          <Field label="Location (optional)">
            <input style={inputStyle} value={form.extraConfig?.location || ''}
              onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, location: e.target.value })}
              placeholder="Auto-detected — set only to force a region (EU, US, europe-west1…)" />
          </Field>
          <Field label="Service Account Key (JSON)">
            <textarea style={{ ...inputStyle, minHeight: 80, fontFamily: 'monospace', fontSize: 11 }}
              value={form.extraConfig?.credentials || ''}
              onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, credentials: e.target.value })}
              placeholder={editingId
                ? 'Leave blank to keep the existing key'
                : '{"type":"service_account","project_id":"..."}'} />
            {/* Without a key the BigQuery client falls back on the Application
                Default Credentials of the machine the OpenReport SERVER runs
                on — not of the person's laptop, and a Docker container has none
                unless they were mounted into it. */}
            <div style={fieldHint}>
              Left empty, OpenReport signs in with the Google credentials of the machine its server runs on
              (Application Default Credentials), not those of your computer. A Docker install usually has none: paste a key, then Test Connection.
            </div>
          </Field>
        </>
      )}

      {/* Snowflake fields — no host/port: the account identifier already carries
          the region and cloud, and the warehouse is the compute, separate from
          the database that holds the data. */}
      {form.dbType === 'snowflake' && (
        <>
          <Field label="Account identifier" required invalid={missing.includes('Account identifier')}>
            <input style={inputStyle} value={form.extraConfig?.account || ''}
              onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, account: e.target.value })}
              placeholder="myorg-myaccount — the part before .snowflakecomputing.com" />
          </Field>
          <Field label="Warehouse">
            {/* Without a warehouse Snowflake has no compute to run on and
                refuses every query, with an error that names neither. */}
            <input style={inputStyle} value={form.extraConfig?.warehouse || ''}
              onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, warehouse: e.target.value })}
              placeholder="COMPUTE_WH" />
          </Field>
          <Field label="Database" required invalid={missing.includes('Database')}>
            <input style={inputStyle} value={form.dbName} onChange={(e) => updateForm('dbName', e.target.value)} placeholder="SNOWFLAKE_SAMPLE_DATA" />
          </Field>
          <div style={_hs3}>
            <Field label="Schema (optional)" style={_hs4}>
              <input style={inputStyle} value={form.extraConfig?.schema || ''}
                onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, schema: e.target.value })} placeholder="PUBLIC" />
            </Field>
            <Field label="Role (optional)" style={_hs5}>
              <input style={inputStyle} value={form.extraConfig?.role || ''}
                onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, role: e.target.value })} placeholder="ACCOUNTADMIN" />
            </Field>
          </div>
          <div style={_hs3}>
            <Field label="User" style={_hs4}>
              <input style={inputStyle} value={form.dbUser} onChange={(e) => updateForm('dbUser', e.target.value)} />
            </Field>
            <Field label="Password" style={_hs5}>
              <input style={inputStyle} type="password" value={form.dbPassword}
                onChange={(e) => updateForm('dbPassword', e.target.value)}
                placeholder={editingId ? 'Leave blank to keep existing' : ''} />
            </Field>
          </div>
        </>
      )}

      {/* Oracle: an Oracle service is host:port/service — the service name is not
          the database name, and it is what the listener resolves. */}
      {form.dbType === 'oracle' && (
        <>
          <Field label="Service name" required invalid={missing.includes('Service name')}>
            <input style={inputStyle} value={form.dbName} onChange={(e) => updateForm('dbName', e.target.value)}
              placeholder="ORCLPDB1 — the service, not the database file" />
          </Field>
          <Field label="Connect string (optional)">
            {/* Overrides host/port/service above — for a TNS alias or an Easy
                Connect string with extra parameters. */}
            <input style={inputStyle} value={form.extraConfig?.connectString || ''}
              onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, connectString: e.target.value })}
              placeholder="Leave blank to build it from Host, Port and Service name" />
          </Field>
          <Field label="Schema (optional)">
            {/* Defaults to the connecting user, which is what Oracle does too. */}
            <input style={inputStyle} value={form.extraConfig?.schema || ''}
              onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, schema: e.target.value })}
              placeholder="Defaults to the connecting user" />
          </Field>
        </>
      )}

      {/* Databricks fields — the workspace hostname goes in Host above; what
          picks one SQL warehouse out of the workspace is the HTTP path. */}
      {form.dbType === 'databricks' && (
        <>
          <Field label="HTTP path" required invalid={missing.includes('HTTP path')}>
            <input style={inputStyle} value={form.extraConfig?.httpPath || ''}
              onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, httpPath: e.target.value })}
              placeholder="/sql/1.0/warehouses/abc123 — from the warehouse's Connection details" />
          </Field>
          <div style={_hs3}>
            <Field label="Catalog (optional)" style={_hs4}>
              <input style={inputStyle} value={form.extraConfig?.catalog || ''}
                onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, catalog: e.target.value })}
                placeholder="main — Unity Catalog names in three levels" />
            </Field>
            <Field label="Schema (optional)" style={_hs5}>
              <input style={inputStyle} value={form.extraConfig?.schema || ''}
                onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, schema: e.target.value })} placeholder="default" />
            </Field>
          </div>
        </>
      )}

      {/* ClickHouse serves HTTP on 8123 and HTTPS on 8443 — two ports for one
          server, so the checkbox moves the default port with it. */}
      {form.dbType === 'clickhouse' && (
        <Field label="TLS">
          <label style={_hs6}>
            <input type="checkbox"
              checked={!!form.extraConfig?.secure}
              onChange={(e) => {
                const secure = e.target.checked;
                updateForm('extraConfig', { ...form.extraConfig, secure });
                updateForm('port', secure ? 8443 : 8123);
              }} />
            Connect over HTTPS (port 8443)
          </label>
        </Field>
      )}

      {/* SQL Server on-prem: a named instance has no fixed port — the SQL Browser
          service resolves it from the name, so the port field is ignored then. */}
      {form.dbType === 'mssql' && (
        <Field label="Named instance (optional)">
          <input style={inputStyle} value={form.extraConfig?.instanceName || ''}
            onChange={(e) => updateForm('extraConfig', { ...form.extraConfig, instanceName: e.target.value })}
            placeholder="SQLEXPRESS — leave blank for a default instance on the port above" />
        </Field>
      )}

      {/* DuckDB: a database file, imported rather than opened in place. */}
      {isFileSource && (
        <Field label="Database file">
          <input
            type="file"
            accept=".duckdb,.ddb,.db,.sqlite,.sqlite3"
            onChange={(e) => { setDbFile(e.target.files?.[0] || null); setTestResult(null); }}
            style={fileInputStyle}
          />
          <div style={fileHintStyle}>
            {editingId
              ? 'A DuckDB (.duckdb) or SQLite (.db, .sqlite) file. Leave empty to keep the current data.'
              : 'A DuckDB (.duckdb) or SQLite (.db, .sqlite) file. Every table it contains becomes a table of this source.'}
          </div>
        </Field>
      )}

      {!isFileSource && (
        <SqlTablesEditor
          tables={form.sqlTables || []}
          onChange={(list) => setForm((prev) => ({ ...prev, sqlTables: list }))}
          preview={async (name, sql) => (await (editingId
            ? api.post(`/datasources/${editingId}/sql-tables/preview`, { name, sql })
            : api.post('/datasources/sql-tables/preview', { name, sql, connection: form }))).data}
        />
      )}

      {testResult && (
        <div role={testResult.success ? 'status' : 'alert'} style={resultBox(testResult.success)}>
          {testResult.success ? <TbCircleCheck size={18} style={resultIcon} /> : <TbAlertCircle size={18} style={resultIcon} />}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 650 }}>{testResult.title || (testResult.success ? 'Connection successful' : 'Failed')}</div>
            {testResult.message && <div style={resultText}>{testResult.message}</div>}
          </div>
        </div>
      )}

      <div style={_hs7}>
        <button className="btn-hover" onClick={onCancel} style={secondaryBtn}>Cancel</button>
        {!isFileSource && (
          <button className="btn-hover btn-hover-accent" onClick={handleTest} disabled={testing} style={{ ...secondaryBtn, color: 'var(--accent-primary)', borderColor: 'var(--accent-primary)' }}>
            {testing ? 'Testing...' : 'Test Connection'}
          </button>
        )}
        <button className="btn-hover btn-hover-primary" onClick={handleSave} disabled={saving} style={primaryBtn}>
          {saving ? (isFileSource && dbFile ? 'Importing...' : 'Saving...') : (editingId ? 'Update' : (isFileSource ? 'Import' : 'Save'))}
        </button>
      </div>
    </div>
  );
}

/**
 * Helper used by callers of DatasourceForm to chain "create datasource → create
 * model → navigate to model editor (table selection)". Exposed so both the
 * Datasources page and the Dashboard new-report modal share the same flow.
 */
export async function createModelAndNavigate(navigate, datasource, options = {}) {
  if (!datasource?.id) return false;
  try {
    const res = await api.post('/models', {
      name: datasource.name || 'New Model', datasourceId: datasource.id, description: '',
      ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
    });
    const modelId = res.data?.model?.id;
    if (modelId) {
      // `then=newReport` tells the model editor to bounce back to the
      // dashboard's new-report wizard once the user saves the model.
      // `title` carries the report title the user already typed so it
      // survives the round trip.
      const params = new URLSearchParams();
      // The model assistant is asked `request` on arrival; a report described
      // on the empty Reports stage (`reportRequest`) waits for the model.
      if (options.request) {
        handOver('model', modelId, options.request);
        if (options.reportRequest) handOver('describe', modelId, options.reportRequest, DESCRIBE_MAX_AGE_MS);
        params.set('assistant', 'ask');
      } else if (options.then) params.set('then', options.then);
      if (options.title) params.set('title', options.title);
      const qs = params.toString();
      navigate(`/models/${modelId}${qs ? '?' + qs : ''}`);
      return true;
    }
  } catch (err) {
    console.error('Auto-model creation failed:', err);
    // A duplicate model name (409) lands here — tell the user why the flow
    // stopped instead of silently returning to the previous screen.
    toast(err?.response?.data?.error || 'Failed to create model');
  }
  return false;
}

// The file connector: drop the file or pick it, then the usual import dialog.
function FileStep({ workspaceId, onImported, onCancel }) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <button type="button" style={dropZoneStyle(over)} onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) setFile(f); }}>
        <TbUpload size={22} />
        <span>Drop your file here, or click to choose it</span>
        <span style={fileHintStyle}>CSV, Excel, Parquet, JSON, SQLite or DuckDB — every sheet or table becomes a table of the source. Accounting books — a French FEC, a SAF-T or XAF audit file, a SIE or DATEV export — are recognised (a general ledger in CSV or Excel too, with its import options) and offered a ready-made accounting report.</span>
      </button>
      <input ref={inputRef} type="file" accept={FILE_IMPORT_ACCEPT} style={{ display: 'none' }} aria-label="File to import"
        onChange={(e) => { setFile(e.target.files?.[0] || null); e.target.value = ''; }} />
      <div style={_hs7}>
        <button className="btn-hover" onClick={onCancel} style={secondaryBtn}>Cancel</button>
      </div>
      {file && (
        <FileImportDialog file={file} mode="create" workspaceId={workspaceId}
          onDone={(data) => { setFile(null); onImported(data.datasource); }}
          onFailed={() => {}} onCancel={() => setFile(null)} />
      )}
    </>
  );
}

const dropZoneStyle = (over) => ({
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, width: '100%', boxSizing: 'border-box',
  padding: '24px 16px', marginBottom: 12, fontSize: 13, fontFamily: 'inherit', textAlign: 'center',
  color: 'var(--text-secondary)', cursor: 'pointer', borderRadius: 8,
  border: `1.5px dashed ${over ? 'var(--accent-primary)' : 'var(--border-strong)'}`,
  background: over ? 'var(--accent-primary-soft)' : 'var(--bg-app)',
});

function Field({ label, children, style, required = false, invalid = false }) {
  return (
    <div style={{ marginBottom: 12, ...style }} className={invalid ? 'ds-field-invalid' : undefined}>
      <label style={_hs8}>
        {label}
        {required && <span style={{ color: 'var(--state-danger)', marginLeft: 3 }} aria-hidden="true">*</span>}
      </label>
      {children}
      {invalid && <div role="alert" style={invalidNote}>Required</div>}
    </div>
  );
}

const fieldHint = { marginTop: 4, fontSize: 12, lineHeight: 1.45, color: 'var(--text-muted)' };
// OK in green, KO in red, in either theme.
const resultBox = (ok) => ({
  display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 8, fontSize: 13, lineHeight: 1.45, marginBottom: 12,
  background: ok ? 'var(--state-success-soft)' : 'var(--state-danger-soft)',
  color: ok ? 'var(--state-success)' : 'var(--state-danger)',
  border: `1px solid ${ok ? 'var(--state-success)' : 'var(--state-danger-border)'}`,
});
const resultIcon = { flexShrink: 0, marginTop: 1 };
const resultText = { color: 'var(--text-primary)', wordBreak: 'break-word', whiteSpace: 'pre-wrap' };
const invalidNote = { marginTop: 4, fontSize: 12, color: 'var(--state-danger)' };


const primaryBtn = {
  padding: '8px 16px', fontSize: 14, fontWeight: 600, border: 'none',
  borderRadius: 6, background: 'var(--accent-primary)', color: '#fff', cursor: 'pointer',
};

const secondaryBtn = {
  padding: '8px 16px', fontSize: 14, background: 'var(--bg-panel)', color: 'var(--text-secondary)',
  border: '1px solid var(--border-default)', borderRadius: 6, cursor: 'pointer',
};

const inputStyle = {
  width: '100%', padding: '8px 10px', border: '1px solid var(--border-default)',
  borderRadius: 6, fontSize: 14, outline: 'none', boxSizing: 'border-box',
};
const fileInputStyle = { ...inputStyle, padding: '6px 10px', fontSize: 13 };
const fileHintStyle = { marginTop: 4, fontSize: 12, color: 'var(--text-muted)' };

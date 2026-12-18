import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import api from '../../utils/api';
import { routeJoin, bezierAt } from '../../utils/joinRouting';
import { keyRank, sortColumns } from '../../utils/columnKeys';
import ConnectorIcon from '../AppShell/ConnectorIcon';
import ColumnTypePopover from './ColumnTypePopover';
import ConfirmDialog from '../ConfirmDialog/ConfirmDialog';
import { joinTypeMismatch } from '../../utils/joinTypes';
import { matchColumns, allFlagged } from '../../utils/bulkFlag';

const _hs0 = {
          position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)',
          zIndex: 20, display: 'flex', alignItems: 'center', gap: 8,
          background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8,
          padding: '10px 16px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
          animation: 'fadeIn 0.2s ease',
        };
const _hs1 = {
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 22, height: 22, borderRadius: '50%',
            background: '#dc2626', color: '#fff', fontSize: 13, fontWeight: 700,
            flexShrink: 0,
          };
const _hs2 = { fontSize: 12, color: '#991b1b', fontWeight: 500 };
const _hs3 = {
            background: 'transparent', border: '1px solid transparent', cursor: 'pointer',
            color: 'var(--state-danger)', fontSize: 16, padding: '2px 6px', lineHeight: 1, flexShrink: 0,
            borderRadius: 4,
          };
const _hs4 = { position: 'absolute', bottom: 12, right: 12, zIndex: 10, display: 'flex', gap: 4, background: 'var(--bg-panel)', borderRadius: 6, boxShadow: '0 1px 4px rgba(0,0,0,0.12)', padding: 4 };
const _hs5 = { fontSize: 12, padding: '4px 6px', color: 'var(--text-muted)', minWidth: 36, textAlign: 'center' };
const _hs6 = { width: '100%', height: '100%' };
const _hs7 = { cursor: 'pointer' };
const _hs8 = { pointerEvents: 'none' };
const _hs9 = { cursor: 'pointer' };
const _hs10 = { pointerEvents: 'none' };
const _hsHelp = { cursor: 'help' };

// What a join links, for the tooltip on its line; a problem below.
function joinTooltip(join, cardinality, problem) {
  const line = `${join.from_table}.${join.from_column} → ${join.to_table}.${join.to_column} (${cardinality.from}:${cardinality.to})`;
  return problem ? `${line}\n⚠ ${problem}` : line;
}
const _hs11 = { cursor: 'move' };
const _hs12 = { pointerEvents: 'none' };
const _hs13 = { pointerEvents: 'none' };
const _hs14 = { pointerEvents: 'none' };
const _hs15 = { cursor: 'pointer' };
const _hs16 = { cursor: 'pointer' };
const _hs17 = { pointerEvents: 'none' };
const _hs18 = { cursor: 'pointer' };
const _hs19 = { cursor: 'pointer' };
const _hs20 = { pointerEvents: 'none' };
const _hs21 = { cursor: 'pointer' };
const _hs22 = { cursor: 'pointer' };
const _hs23 = { pointerEvents: 'none' };
const _hs24 = { cursor: 'pointer' };
const _hs25 = { cursor: 'pointer' };
const _hs26 = { cursor: 'crosshair' };
const _hs27 = { cursor: 'crosshair' };
const _hs28 = { cursor: 'pointer' };

const TABLE_WIDTH = 220;
const HEADER_HEIGHT = 44;
// The source's mark on a table card's corner: a white disc, so the
// connector's logo reads over the dark header.
const cornerMark = {
  width: 26, height: 26, margin: 6, borderRadius: '50%', background: '#fff',
  border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box',
};
const TYPE_BAR_HEIGHT = 20;
const SEARCH_HEIGHT = 26;
const ROW_HEIGHT = 24;
const COL_DOT_RADIUS = 6;
const DOT_HIT_RADIUS = 11;
const DEFAULT_MAX_VISIBLE = 8;
const TABLE_TYPES = [null, 'dimension', 'fact']; // null = unset, cycle through
const TABLE_TYPE_COLORS = {
  dimension: { header: '#6d28d9', border: '#7c3aed', badge: '#7c3aed', label: 'DIM' },
  fact: { header: '#9a3412', border: '#f97316', badge: '#f97316', label: 'FACT' },
};

export default function SchemaCanvas({
  tables, // { tableName: [columns] }
  positions, // { tableName: { x, y } }
  joins, // [{ from_table, from_column, to_table, to_column, cardinality, type }]
  dimensions,
  measures,
  onPositionsChange,
  // Handed (table) → the height its card has now (expanded, search open):
  // Arrange tables lays the cards out by it, not by a collapsed card's.
  onCardHeights = null,
  onJoinsChange,
  onAddDimension,
  onAddMeasure,
  onFlagColumns, // (matches, 'dimension' | 'measure') => void — the D / M tags applied to a whole search
  modelId, // used by the cardinality auto-detect endpoint
  datasourceId,
  // Tables of a file the model links: { [name]: { sourceId, sourceName, table } }.
  // They are named `alias__table` in the model; the card shows the table under
  // its source's name, and counts its rows in that source.
  linkedTables = {},
  // Every table's source: { [name]: { type, name } }, type 'file' or the
  // engine. Its mark sits at the left of the card's header.
  tableSources = {},
  isDateType,
  rlsTable, // the table currently flagged as the RLS table (if any)
  onOpenRLS, // (tableName) => void — opens the RLS dialog for that table
  onRemoveTable, // (tableName) => void — remove the table from the model schema
  columnTypes, // { "table.column": "date" | "string" | "number" | "boolean" }
  onColumnTypeChange, // (table, column, newType | 'auto') => void
  onValidateColumnType, // async (table, column, type) => void — runs the backend sample
  validatingColumn, // "table.column" while a validation request is in flight (or null)
  validationResults, // { "table.column": { validRatio, sampleSize, ... } }
}) {
  const svgRef = useRef(null);
  const containerRef = useRef(null);
  const [draggingTable, setDraggingTable] = useState(null);
  // Inline popover anchor: { table, column, dataType, screenX, screenY } when
  // the user clicks a column's type badge to override its inferred type.
  const [typePopover, setTypePopover] = useState(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [linkDrag, setLinkDrag] = useState(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [collapsedTables, setCollapsedTables] = useState({});
  // Each card's field search: { tableName: text }. A table is absent while
  // its search is closed — the magnifier of the type bar opens it.
  const [columnSearch, setColumnSearch] = useState({});
  const searchOf = useCallback((tableName) => (columnSearch[tableName] || '').trim().toLowerCase(), [columnSearch]);
  const toggleSearch = (tableName) => setColumnSearch((prev) => {
    const next = { ...prev };
    if (tableName in next) delete next[tableName]; else next[tableName] = '';
    return next;
  });
  // Where a card's column rows start: under the header, the type bar and,
  // when open, the search.
  const rowsTop = useCallback((tableName) => (
    HEADER_HEIGHT + TYPE_BAR_HEIGHT + (tableName in columnSearch ? SEARCH_HEIGHT : 0)
  ), [columnSearch]);
  // Why the last link drawn was refused (a loop) or is suspect (types).
  const [linkWarning, setLinkWarning] = useState(null);
  const [tableCounts, setTableCounts] = useState({}); // { tableName: { count: number, loading: boolean } }
  // The SVG node can only raise the question — the dialog answering it is a
  // Portal, since a <button> has no business inside <svg>.
  const [pendingRemove, setPendingRemove] = useState(null);

  const fetchTableCount = useCallback(async (tableName) => {
    const linked = linkedTables[tableName];
    const sourceId = linked ? linked.sourceId : datasourceId;
    const physical = linked ? linked.table : tableName;
    if (!sourceId) return;
    setTableCounts((prev) => ({ ...prev, [tableName]: { ...prev[tableName], loading: true } }));
    try {
      // Quote table name for schema.table format
      const quoted = physical.includes('.')
        ? physical.split('.').map((p) => `"${p}"`).join('.')
        : `"${physical}"`;
      const res = await api.post(`/datasources/${sourceId}/query`, {
        sql: `SELECT COUNT(*) AS cnt FROM ${quoted}`,
      });
      const cnt = res.data.rows?.[0]?.cnt ?? res.data.rows?.[0]?.count ?? '?';
      setTableCounts((prev) => ({ ...prev, [tableName]: { count: Number(cnt), loading: false } }));
    } catch {
      setTableCounts((prev) => ({ ...prev, [tableName]: { count: '?', loading: false } }));
    }
  }, [datasourceId, linkedTables]);

  const tableNames = Object.keys(tables);

  // Sorted columns per table, narrowed to the card's search
  const sortedTables = useMemo(() => {
    const result = {};
    for (const [name, cols] of Object.entries(tables)) {
      const q = searchOf(name);
      result[name] = sortColumns(q ? cols.filter((c) => String(c.column_name || '').toLowerCase().includes(q)) : cols);
    }
    return result;
  }, [tables, searchOf]);

  // Get visible columns for a table (respecting collapse)
  // The database type of a column, as the table list carries it.
  const columnType = useCallback(
    (table, column) => (tables[table] || []).find((c) => c.column_name === column)?.data_type,
    [tables],
  );

  const getVisibleColumns = useCallback((tableName) => {
    const cols = sortedTables[tableName] || [];
    if (searchOf(tableName)) return cols; // a match hidden behind "show more" would look like none
    if (collapsedTables[tableName] === false) return cols; // explicitly expanded
    if (collapsedTables[tableName] === true || cols.length > DEFAULT_MAX_VISIBLE) {
      return cols.slice(0, DEFAULT_MAX_VISIBLE);
    }
    return cols;
  }, [sortedTables, collapsedTables, searchOf]);

  // Rows drawn on a card: a search matching nothing still gets one, to say so.
  const rowCount = useCallback((tableName) => (
    getVisibleColumns(tableName).length || (searchOf(tableName) ? 1 : 0)
  ), [getVisibleColumns, searchOf]);

  const isExpanded = useCallback((tableName) => {
    const cols = sortedTables[tableName] || [];
    if (cols.length <= DEFAULT_MAX_VISIBLE) return true;
    return collapsedTables[tableName] === false;
  }, [sortedTables, collapsedTables]);

  const hasMore = useCallback((tableName) => {
    return !searchOf(tableName) && (sortedTables[tableName] || []).length > DEFAULT_MAX_VISIBLE;
  }, [sortedTables, searchOf]);

  // The height each card has now, for Arrange tables (see onCardHeights).
  useEffect(() => {
    onCardHeights?.((tableName) => (tables[tableName]
      ? rowsTop(tableName) + rowCount(tableName) * ROW_HEIGHT + (hasMore(tableName) ? 24 : 0) + 4
      : NaN));
  }, [onCardHeights, tables, rowsTop, rowCount, hasMore]);

  const toggleExpand = (tableName) => {
    setCollapsedTables((prev) => ({ ...prev, [tableName]: prev[tableName] === false ? true : false }));
  };

  // Convert screen coords to SVG coords
  const screenToSvg = useCallback((clientX, clientY) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  }, [pan, zoom]);

  // Get position of a column dot
  const getColumnPos = useCallback((tableName, columnName, side = 'right') => {
    const pos = positions[tableName];
    if (!pos) return { x: 0, y: 0 };
    const cols = getVisibleColumns(tableName);
    let colIndex = cols.findIndex((c) => c.column_name === columnName);
    if (colIndex === -1) {
      // Column might be hidden - use last visible row position
      colIndex = cols.length;
    }
    const y = pos.y + rowsTop(tableName) + colIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
    const x = side === 'right' ? pos.x + TABLE_WIDTH : pos.x;
    return { x, y };
  }, [positions, getVisibleColumns, rowsTop]);

  // Table drag
  const handleTableMouseDown = (e, tableName) => {
    if (e.button !== 0) return;
    coarseRef.current = e.pointerType === 'touch';
    e.stopPropagation();
    // Prevent the browser from starting a text selection when the user
    // initiates a drag on the canvas. Without this, mousemove past nearby
    // <text> elements highlights them and the cursor reverts to "I-beam".
    e.preventDefault();
    const pos = positions[tableName] || { x: 0, y: 0 };
    const svgPt = screenToSvg(e.clientX, e.clientY);
    setDraggingTable(tableName);
    setDragOffset({ x: svgPt.x - pos.x, y: svgPt.y - pos.y });
  };

  // Column link drag
  const handleColumnDotDown = (e, tableName, columnName, side = 'right') => {
    coarseRef.current = e.pointerType === 'touch';
    e.stopPropagation();
    // Same as table drag: stop the browser from selecting <text> labels in
    // adjacent rows while the user drags a join line.
    e.preventDefault();
    const pos = getColumnPos(tableName, columnName, side);
    const svgPt = screenToSvg(e.clientX, e.clientY);
    setLinkDrag({
      fromTable: tableName,
      fromColumn: columnName,
      fromX: pos.x,
      fromY: pos.y,
      mouseX: svgPt.x,
      mouseY: svgPt.y,
    });
  };

  // Fingers on the background, by pointer id. One finger pans; a second turns
  // the gesture into a pinch, which zooms around the point between the two.
  const touchesRef = useRef(new Map());
  const pinchRef = useRef(null); // { dist, zoom, pan, mid } at the start of the pinch
  // A finger is coarser than a cursor: joins snap from further away.
  const coarseRef = useRef(false);

  // Pan start (background)
  const handleBgMouseDown = (e) => {
    if (e.button !== 0) return;
    coarseRef.current = e.pointerType === 'touch';
    if (e.pointerType === 'touch') {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchesRef.current.size === 2) {
        const [a, b] = [...touchesRef.current.values()];
        const rect = containerRef.current?.getBoundingClientRect() || { left: 0, top: 0 };
        pinchRef.current = {
          dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
          zoom,
          pan,
          mid: { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top },
        };
        setPanning(false);
        return;
      }
    }
    setPanning(true);
    setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };

  // Zoom with mouse wheel — anchors the scale change on the cursor so the
  // logical point under the cursor stays put. Closes over the latest
  // zoom + pan via the dependency list (re-registering on every change is
  // cheap and avoids the stale-closure bug of the previous version).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleWheel = (e) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.08 : 0.08;
      const nextZoom = Math.min(2, Math.max(0.3, zoom + delta));
      if (nextZoom === zoom) return;
      const rect = container.getBoundingClientRect();
      // Cursor position relative to the container (== relative to the SVG
      // since they share the same box).
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      // The inner <g> uses transform="translate(pan) scale(zoom)", so a
      // screen point P maps to logical (P - pan) / zoom. We pick the new
      // pan so the same logical point lands at the same screen point
      // after the scale change.
      const ratio = nextZoom / zoom;
      setZoom(nextZoom);
      setPan({
        x: cx - (cx - pan.x) * ratio,
        y: cy - (cy - pan.y) * ratio,
      });
    };
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [zoom, pan]);

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (e.pointerType === 'touch' && touchesRef.current.has(e.pointerId)) {
        touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const pinch = pinchRef.current;
        if (pinch && touchesRef.current.size >= 2) {
          const [a, b] = [...touchesRef.current.values()];
          const nextZoom = Math.min(2, Math.max(0.3, pinch.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist)));
          // Same anchoring as the wheel: the logical point under the middle
          // of the two fingers stays under it.
          const ratio = nextZoom / pinch.zoom;
          setZoom(nextZoom);
          setPan({ x: pinch.mid.x - (pinch.mid.x - pinch.pan.x) * ratio, y: pinch.mid.y - (pinch.mid.y - pinch.pan.y) * ratio });
          return;
        }
      }
      if (draggingTable) {
        const svgPt = screenToSvg(e.clientX, e.clientY);
        onPositionsChange({ ...positions, [draggingTable]: { ...positions[draggingTable], x: svgPt.x - dragOffset.x, y: svgPt.y - dragOffset.y } });
      }
      if (linkDrag) {
        const svgPt = screenToSvg(e.clientX, e.clientY);
        setLinkDrag((prev) => prev ? { ...prev, mouseX: svgPt.x, mouseY: svgPt.y } : null);
      }
      if (panning) {
        setPan({ x: e.clientX - panStart.x, y: e.clientY - panStart.y });
      }
    };

    const handleMouseUp = (e) => {
      if (touchesRef.current.has(e.pointerId)) {
        touchesRef.current.delete(e.pointerId);
        if (pinchRef.current) {
          // The pinch is over once one finger lifts; the one left down does
          // not pan from where it happens to be.
          if (touchesRef.current.size < 2) pinchRef.current = null;
          setPanning(false);
          return;
        }
      }
      if (linkDrag) {
        const dropPt = screenToSvg(e.clientX, e.clientY);
        const SNAP_DISTANCE = coarseRef.current ? 36 / zoom : 20;
        let bestMatch = null;
        let bestDist = SNAP_DISTANCE;

        // Find the closest column dot to the drop point
        for (const tName of Object.keys(tables)) {
          if (!positions[tName]) continue;
          const visibleCols = getVisibleColumns(tName);
          for (const col of visibleCols) {
            // Check both left and right dots
            for (const side of ['left', 'right']) {
              const dotPos = getColumnPos(tName, col.column_name, side);
              const dx = dropPt.x - dotPos.x;
              const dy = dropPt.y - dotPos.y;
              const dist = Math.sqrt(dx * dx + dy * dy);
              if (dist < bestDist) {
                bestDist = dist;
                bestMatch = { table: tName, column: col.column_name };
              }
            }
          }
        }

        if (bestMatch && (bestMatch.table !== linkDrag.fromTable || bestMatch.column !== linkDrag.fromColumn)) {
          const exists = joins.some(
            (j) => (j.from_table === linkDrag.fromTable && j.from_column === linkDrag.fromColumn && j.to_table === bestMatch.table && j.to_column === bestMatch.column) ||
                   (j.to_table === linkDrag.fromTable && j.to_column === linkDrag.fromColumn && j.from_table === bestMatch.table && j.from_column === bestMatch.column)
          );
          if (!exists) {
            if (wouldCreateCycle(linkDrag.fromTable, bestMatch.table, joins)) {
              setLinkWarning(`Cannot link ${linkDrag.fromTable} → ${bestMatch.table}: it would make a loop of relations.`);
              setTimeout(() => setLinkWarning(null), 4000);
            } else {
              // Optimistic create with the star-schema default cardinality
              // (*:1). The auto-detect runs in the background and overrides
              // each side from the sample.
              const fromTbl = linkDrag.fromTable, fromCol = linkDrag.fromColumn;
              const toTbl = bestMatch.table, toCol = bestMatch.column;
              // Kept — the user may know better on a lenient engine — but said
              // now: on most, the first report on this join fails.
              const mismatch = joinTypeMismatch(columnType(fromTbl, fromCol), columnType(toTbl, toCol));
              if (mismatch) {
                setLinkWarning(`${fromTbl}.${fromCol} (${mismatch.from}) and ${toTbl}.${toCol} (${mismatch.to}) do not match: most databases cannot compare them. Link the key columns of both tables instead.`);
                setTimeout(() => setLinkWarning(null), 10000);
              }
              onJoinsChange([...joins, {
                from_table: fromTbl, from_column: fromCol,
                to_table: toTbl, to_column: toCol,
                cardinality: { from: '*', to: '1' },
              }]);
              if (modelId) {
                Promise.all([
                  detectCardinalitySide(fromTbl, fromCol),
                  detectCardinalitySide(toTbl, toCol),
                ]).then(([fromC, toC]) => {
                  // Re-read joins through the setter so we don't clobber
                  // edits made between create and detect completion.
                  onJoinsChange((prev) => {
                    const next = Array.isArray(prev) ? [...prev] : [];
                    const idx = next.findIndex((j) =>
                      j.from_table === fromTbl && j.from_column === fromCol &&
                      j.to_table === toTbl && j.to_column === toCol);
                    if (idx === -1) return prev;
                    next[idx] = { ...next[idx], cardinality: { from: fromC, to: toC } };
                    return next;
                  });
                }).catch(() => {});
              }
            }
          }
        }
        setLinkDrag(null);
      }
      setDraggingTable(null);
      setPanning(false);
    };

    // Pointer events, not mouse ones: a finger sends no mousemove while it
    // drags, so tables, joins and the pan were out of reach on a phone.
    window.addEventListener('pointermove', handleMouseMove);
    window.addEventListener('pointerup', handleMouseUp);
    window.addEventListener('pointercancel', handleMouseUp);
    return () => {
      window.removeEventListener('pointermove', handleMouseMove);
      window.removeEventListener('pointerup', handleMouseUp);
      window.removeEventListener('pointercancel', handleMouseUp);
    };
  }, [draggingTable, dragOffset, linkDrag, panning, panStart, pan, zoom, positions, joins, tables, getVisibleColumns, getColumnPos, onPositionsChange, onJoinsChange, screenToSvg, columnType]);

  // Toggle a cardinality marker (1 ↔ *) on one end of a join. The SQL
  // JOIN keyword (LEFT/INNER) is derived server-side from cardinality, so
  // the user no longer manipulates it directly.
  const toggleCardinality = (index, side) => {
    const j = joins[index];
    const c = j.cardinality || { from: '*', to: '1' };
    const next = { ...c, [side]: c[side] === '1' ? '*' : '1' };
    onJoinsChange(joins.map((join, i) => i === index ? { ...join, cardinality: next } : join));
  };

  // Sample-based suggestion for a single side. Returns '1' or '*' (best
  // effort — failures fall back to the * default which matches the
  // common star-schema fact side). Re-used both at join creation and
  // when the user explicitly asks to refresh the suggestion.
  const detectCardinalitySide = async (table, column) => {
    try {
      const res = await api.post(`/models/${modelId}/detect-cardinality`, { table, column });
      return res.data?.cardinality === '1' ? '1' : '*';
    } catch { return '*'; }
  };

  // Detect if adding a directed join fromTable → toTable would create a
  // directed cycle. Edge orientation now follows cardinality: the edge
  // points from the "*" (many) side to the "1" (one) side — i.e. fact → dim.
  // For 1:* joins we flip from_table/to_table accordingly. The proposed
  // new edge is assumed to be *:1 (the post-creation default) which matches
  // a typical star-schema add.
  const wouldCreateCycle = (fromTable, toTable, currentJoins) => {
    const orient = (j) => {
      const c = j.cardinality;
      if (c?.from === '1' && c?.to === '*') {
        return [j.to_table, j.from_table]; // flip to keep "*" → "1"
      }
      return [j.from_table, j.to_table];
    };
    const adj = {};
    for (const j of currentJoins) {
      const [src, dst] = orient(j);
      if (!adj[src]) adj[src] = [];
      adj[src].push(dst);
    }
    const visited = new Set();
    const queue = [toTable];
    visited.add(toTable);
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === fromTable) return true;
      for (const neighbor of (adj[current] || [])) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
    return false;
  };

  const cycleTableType = useCallback((tableName) => {
    const current = positions[tableName]?.tableType || null;
    const currentIdx = TABLE_TYPES.indexOf(current);
    const nextType = TABLE_TYPES[(currentIdx + 1) % TABLE_TYPES.length];
    onPositionsChange({
      ...positions,
      [tableName]: { ...positions[tableName], tableType: nextType },
    });
  }, [positions, onPositionsChange]);

  // Match by normalized (trimmed, case-insensitive) name so the D/M badges stay
  // visible even if the column / table name was stored with subtle differences
  // (BOM, trailing whitespace, casing) compared to what the schema endpoint returns.
  const norm = (s) => String(s ?? '').trim().toLowerCase();
  const dimensionKeys = useMemo(
    () => new Set(dimensions.map((d) => `${norm(d.table)}\u0000${norm(d.column)}`)),
    [dimensions],
  );
  const measureKeys = useMemo(
    () => new Set(measures.map((m) => `${norm(m.table)}\u0000${norm(m.column)}`)),
    [measures],
  );
  const isDimension = (table, col) => dimensionKeys.has(`${norm(table)}\u0000${norm(col)}`);
  const isMeasure = (table, col) => measureKeys.has(`${norm(table)}\u0000${norm(col)}`);

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: '100%', overflow: 'hidden', position: 'relative', cursor: panning ? 'grabbing' : 'grab', userSelect: 'none', WebkitUserSelect: 'none', touchAction: 'none' }}
    >
      {pendingRemove && (
        <ConfirmDialog
          title={`Remove "${pendingRemove}" from the model?`}
          body="Joins, dimensions and measures referencing this table are removed with it."
          confirmLabel="Remove table"
          danger
          onConfirm={() => { onRemoveTable(pendingRemove); setPendingRemove(null); }}
          onCancel={() => setPendingRemove(null)}
        />
      )}

      {linkWarning && (
        <div style={_hs0}>
          <span style={_hs1}>!</span>
          <span style={_hs2}>{linkWarning}</span>
          <button className="btn-hover btn-hover-danger" onClick={() => setLinkWarning(null)} style={_hs3}>x</button>
        </div>
      )}

      {/* Zoom controls */}
      <div style={_hs4}>
        <button className="btn-hover" onClick={() => setZoom((z) => Math.min(2, z + 0.15))} style={zoomBtn}>+</button>
        <span style={_hs5}>{Math.round(zoom * 100)}%</span>
        <button className="btn-hover" onClick={() => setZoom((z) => Math.max(0.3, z - 0.15))} style={zoomBtn}>-</button>
        <button className="btn-hover" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} style={{ ...zoomBtn, fontSize: 12, width: 'auto', padding: '4px 8px' }}>Reset</button>
      </div>

      <svg
        ref={svgRef}
        style={_hs6}
        onPointerDown={handleBgMouseDown}
      >
        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
          {/* Arrow markers */}
          <defs>
            <marker id="arrow-right" viewBox="0 0 10 10" refX="8" refY="5" markerWidth={8} markerHeight={8} orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#7c3aed" />
            </marker>
            <marker id="arrow-left" viewBox="0 0 10 10" refX="2" refY="5" markerWidth={8} markerHeight={8} orient="auto-start-reverse">
              <path d="M 10 1 L 2 5 L 10 9 z" fill="#7c3aed" />
            </marker>
            <marker id="arrow-both-start" viewBox="0 0 10 10" refX="2" refY="5" markerWidth={8} markerHeight={8} orient="auto-start-reverse">
              <path d="M 10 1 L 2 5 L 10 9 z" fill="#7c3aed" />
            </marker>
            <marker id="arrow-both-end" viewBox="0 0 10 10" refX="8" refY="5" markerWidth={8} markerHeight={8} orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#7c3aed" />
            </marker>
          </defs>

          {/* Join lines — routing lives in utils/joinRouting.js: curves
              leave a card perpendicular to its edge with a minimum
              stiffness, stacked/overlapping cards get a same-side loop
              around the outside of the stack (facing sides would send the
              curve behind the cards), and collisions with other cards are
              resolved by sampling the actual Bézier. */}
          {(() => {
            const tableRects = {};
            for (const tableName of tableNames) {
              const pos = positions[tableName] || { x: 0, y: 0 };
              const showToggle = hasMore(tableName);
              const toggleHeight = showToggle ? 24 : 0;
              const tableHeight = rowsTop(tableName) + rowCount(tableName) * ROW_HEIGHT + toggleHeight + 4;
              tableRects[tableName] = { x: pos.x, y: pos.y, width: TABLE_WIDTH, height: tableHeight };
            }
            // A join can reference a table not (yet) on the canvas — route
            // it from the origin rather than crashing.
            const rectOf = (name) => tableRects[name] || { x: 0, y: 0, width: TABLE_WIDTH, height: 0 };
            return joins.map((join, i) => {
              const obstacles = tableNames
                .filter((t) => t !== join.from_table && t !== join.to_table)
                .map((t) => tableRects[t]);
              const { from, to, c1x, c1y, c2x, c2y } = routeJoin({
                fromRect: rectOf(join.from_table),
                toRect: rectOf(join.to_table),
                getFromPort: (side) => getColumnPos(join.from_table, join.from_column, side),
                getToPort: (side) => getColumnPos(join.to_table, join.to_column, side),
                obstacles,
              });

              const pathD = `M ${from.x} ${from.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${to.x} ${to.y}`;
              // Delete button sits on the curve itself (t=0.5), which is the
              // apex for detoured curves and the outer bulge for loops.
              const labelX = bezierAt(from.x, c1x, c2x, to.x, 0.5);
              const labelY = bezierAt(from.y, c1y, c2y, to.y, 0.5);

              // Cardinality-driven visuals — replaces the legacy LEFT/INNER
              // pill. Color is derived from the cardinality combo so the
              // user reads the relation shape at a glance:
              //   *:1 / 1:* → purple (typical fact↔dim)
              //   1:1       → cyan-ish (rare but valid)
              //   *:*       → red, to flag a likely modeling mistake
              const cardinality = join.cardinality || (() => {
                // Migrate legacy `type` field into a sensible cardinality
                // for display only — the underlying join object isn't
                // mutated until the user actually edits it.
                if (join.type === 'RIGHT') return { from: '1', to: '*' };
                return { from: '*', to: '1' };
              })();
              const isManyToMany = cardinality.from === '*' && cardinality.to === '*';
              const isOneToOne = cardinality.from === '1' && cardinality.to === '1';
              const color = isManyToMany ? '#dc2626' : isOneToOne ? '#0891b2' : '#7c3aed';
              // Columns of different kinds: dashed amber, the reason on hover.
              const mismatch = joinTypeMismatch(columnType(join.from_table, join.from_column), columnType(join.to_table, join.to_column));
              const mismatchText = mismatch
                && `Types do not match: ${join.from_table}.${join.from_column} is ${mismatch.from}, ${join.to_table}.${join.to_column} is ${mismatch.to}. Most databases cannot compare them: link the key columns, or cast one of them in a SQL table.`;
              const joinText = joinTooltip(join, cardinality, mismatchText);
              // The badge sits on the curve between the start and the delete button.
              const warnX = bezierAt(from.x, c1x, c2x, to.x, 0.3);
              const warnY = bezierAt(from.y, c1y, c2y, to.y, 0.3);

              // Anchor the cardinality markers along the curve, just inside
              // each table edge: t=0.08 from start, t=0.92 from end (close
              // enough to the table without overlapping it).
              const tStart = 0.08, tEnd = 0.92;
              const fromMarkerX = bezierAt(from.x, c1x, c2x, to.x, tStart);
              const fromMarkerY = bezierAt(from.y, c1y, c2y, to.y, tStart);
              const toMarkerX = bezierAt(from.x, c1x, c2x, to.x, tEnd);
              const toMarkerY = bezierAt(from.y, c1y, c2y, to.y, tEnd);

              const renderMarker = (cx, cy, value, side) => (
                <g
                  onClick={(e) => { e.stopPropagation(); toggleCardinality(i, side); }}
                  style={_hs7}
                >
                  <title>Cardinality {value} — click to toggle</title>
                  <circle cx={cx} cy={cy} r={9} fill="#fff" stroke={color} strokeWidth={2} />
                  <text x={cx} y={cy + 4} textAnchor="middle" fontSize={11} fill={color} fontWeight={700}
                    style={_hs8}>
                    {value}
                  </text>
                </g>
              );

              return (
                <g key={`join-${i}`}>
                  <path
                    d={pathD}
                    fill="none" stroke={mismatch ? '#d97706' : color} strokeWidth={2}
                    strokeDasharray={mismatch ? '6 4' : undefined}
                  />
                  {/* A 2 px line (dashed: only its dashes) is hard to hover:
                      an invisible wide twin carries what the join is. */}
                  <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" style={_hsHelp} data-join-hover="">
                    <title>{joinText}</title>
                  </path>
                  {mismatch && (
                    // A badge says there is something wrong to read.
                    <>
                      <g style={_hsHelp} data-join-mismatch="">
                        <title>{mismatchText}</title>
                        <circle cx={warnX} cy={warnY} r={9} fill="#fff7ed" stroke="#d97706" strokeWidth={2} />
                        <text x={warnX} y={warnY + 4} textAnchor="middle" fontSize={12} fill="#d97706" fontWeight={800} style={_hs10}>!</text>
                      </g>
                    </>
                  )}
                  {renderMarker(fromMarkerX, fromMarkerY, cardinality.from, 'from')}
                  {renderMarker(toMarkerX, toMarkerY, cardinality.to, 'to')}
                  {/* Delete button — kept at the curve apex */}
                  <circle cx={labelX} cy={labelY} r={9} fill="#fff" stroke="#fca5a5" strokeWidth={1.5}
                    style={_hs9}
                    onClick={(e) => { e.stopPropagation(); onJoinsChange(joins.filter((_, idx) => idx !== i)); }}
                  >
                    <title>Remove join</title>
                  </circle>
                  <text x={labelX} y={labelY + 4} textAnchor="middle" fontSize={11} fill="#dc2626" fontWeight={600}
                    style={_hs10}>×</text>
                </g>
              );
            });
          })()}

          {/* Drag line preview */}
          {linkDrag && (
            <line x1={linkDrag.fromX} y1={linkDrag.fromY} x2={linkDrag.mouseX} y2={linkDrag.mouseY}
              stroke="#7c3aed" strokeWidth={2} strokeDasharray="4,4" pointerEvents="none" />
          )}

          {/* Tables */}
          {tableNames.map((tableName) => {
            const pos = positions[tableName] || { x: 0, y: 0 };
            const visibleCols = getVisibleColumns(tableName);
            const allCols = sortedTables[tableName] || [];
            const expanded = isExpanded(tableName);
            const showToggle = hasMore(tableName);
            const hiddenCount = allCols.length - visibleCols.length;
            const toggleHeight = showToggle ? 24 : 0;
            const top = rowsTop(tableName);
            const searchOpen = tableName in columnSearch;
            const tableHeight = top + rowCount(tableName) * ROW_HEIGHT + toggleHeight + 4;
            const query = searchOf(tableName);
            const matches = query ? matchColumns({ [tableName]: tables[tableName] }, query) : [];
            const tType = pos.tableType || null;
            const tColors = TABLE_TYPE_COLORS[tType];
            const headerColor = tColors ? tColors.header : '#1e293b';
            const borderColor = tColors ? tColors.border : '#e2e8f0';
            const source = tableSources[tableName];
            const textX = source ? 24 : 10;

            return (
              <g key={tableName} transform={`translate(${pos.x}, ${pos.y})`}>
                {/* Shadow */}
                <rect x={2} y={2} width={TABLE_WIDTH} height={tableHeight} rx={6} fill="rgba(0,0,0,0.06)" />
                {/* Card bg */}
                <rect width={TABLE_WIDTH} height={tableHeight} rx={6} fill="#fff" stroke={borderColor} strokeWidth={tColors ? 2 : 1} />
                {/* Header */}
                <rect width={TABLE_WIDTH} height={HEADER_HEIGHT} rx={6} fill={headerColor} />
                <rect y={HEADER_HEIGHT - 6} width={TABLE_WIDTH} height={6} fill={headerColor} />
                {/* Drag handle area (full header) */}
                <rect width={TABLE_WIDTH} height={HEADER_HEIGHT} rx={6} fill="transparent"
                  style={_hs11} onPointerDown={(e) => handleTableMouseDown(e, tableName)} />
                {/* Clip path for text truncation */}
                <defs>
                  <clipPath id={`clip-header-${tableName.replace(/[^a-zA-Z0-9]/g, '_')}`}>
                    <rect x={textX - 2} y={0} width={TABLE_WIDTH - 28 - textX} height={HEADER_HEIGHT} />
                  </clipPath>
                </defs>
                {/* Schema — or linked source — name (small, above table name) */}
                {(linkedTables[tableName] || tableName.includes('.')) && (
                  <text x={textX} y={15} fontSize={9} fill="#94a3b8" fontWeight={400} style={_hs12}>
                    {linkedTables[tableName]?.sourceName ?? tableName.split('.').slice(0, -1).join('.')}
                  </text>
                )}
                {/* Table name (truncated with clipPath) */}
                <g clipPath={`url(#clip-header-${tableName.replace(/[^a-zA-Z0-9]/g, '_')})`}>
                  <text x={textX} y={linkedTables[tableName] || tableName.includes('.') ? 30 : 28} fontSize={12} fill="#fff" fontWeight={600} style={_hs13}>
                    {linkedTables[tableName]?.table ?? (tableName.includes('.') ? tableName.split('.').pop() : tableName)}
                  </text>
                </g>
                {/* Where the table comes from: its connector's logo (a file's
                    for an imported file), pinned on the card's top-left
                    corner, over its edge. */}
                {source && (
                  <foreignObject x={-16} y={-16} width={40} height={40} style={_hs11}
                    onPointerDown={(e) => handleTableMouseDown(e, tableName)}>
                    <div style={cornerMark} title={source.name}>
                      <ConnectorIcon dbType={source.file ? 'file' : source.type} size={16} />
                    </div>
                  </foreignObject>
                )}
                {/* Row count + refresh — aligned with schema name */}
                {(() => {
                  const tc = tableCounts[tableName];
                  const countText = tc?.loading ? '...' : tc?.count != null ? Number(tc.count).toLocaleString() : '';
                  return (
                    <g>
                      {countText && (
                        <text x={TABLE_WIDTH - 36} y={15} fontSize={9} fill="#94a3b8" fontWeight={400}
                          textAnchor="end" style={_hs14}>
                          {countText} rows
                        </text>
                      )}
                      <text x={TABLE_WIDTH - 22} y={15} fontSize={10} fill="#64748b"
                        textAnchor="end" style={_hs15}
                        onClick={(e) => { e.stopPropagation(); fetchTableCount(tableName); }}>
                        ↻
                      </text>
                      {onRemoveTable && (
                        <g onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => { e.stopPropagation(); setPendingRemove(tableName); }}
                          style={_hs16}>
                          <title>Remove table from model</title>
                          <circle cx={TABLE_WIDTH - 10} cy={12} r={7} fill="rgba(255,255,255,0.15)" />
                          <text x={TABLE_WIDTH - 10} y={16} fontSize={11} fill="#fff" fontWeight={700}
                            textAnchor="middle" style={_hs17}>×</text>
                        </g>
                      )}
                    </g>
                  );
                })()}

                {/* Type bar — below header, click to cycle (none → dimension → fact → none) */}
                <rect y={HEADER_HEIGHT} width={TABLE_WIDTH} height={TYPE_BAR_HEIGHT}
                  fill={tColors ? tColors.badge : '#f1f5f9'} fillOpacity={tColors ? 0.1 : 1}
                  style={_hs18}
                  onClick={(e) => { e.stopPropagation(); cycleTableType(tableName); }} />
                {tColors ? (
                  <g onClick={(e) => { e.stopPropagation(); cycleTableType(tableName); }} style={_hs19}>
                    <rect x={TABLE_WIDTH / 2 - 22} y={HEADER_HEIGHT + 3} width={44} height={14} rx={7}
                      fill={tColors.badge} fillOpacity={0.2} stroke={tColors.badge} strokeWidth={1} />
                    <text x={TABLE_WIDTH / 2} y={HEADER_HEIGHT + 13} textAnchor="middle" fontSize={8} fill={tColors.badge} fontWeight={700}
                      style={_hs20}>
                      {tColors.label}
                    </text>
                  </g>
                ) : (
                  <text x={TABLE_WIDTH / 2} y={HEADER_HEIGHT + 14} textAnchor="middle" fontSize={8} fill="#94a3b8" fontWeight={500}
                    style={_hs21}
                    onClick={(e) => { e.stopPropagation(); cycleTableType(tableName); }}>
                    click to set type
                  </text>
                )}

                {/* Magnifier, at the left end of the type bar: opens / closes the field search. */}
                <g
                  role="button"
                  aria-label={`Search the fields of ${tableName}`}
                  aria-pressed={searchOpen}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); toggleSearch(tableName); }}
                  style={_hs22}
                >
                  <title>{searchOpen ? 'Close the field search' : 'Search the fields of this table'}</title>
                  <rect x={6} y={HEADER_HEIGHT + 2} width={16} height={16} rx={4}
                    fill={searchOpen ? '#7c3aed' : 'transparent'} fillOpacity={searchOpen ? 0.15 : 1} />
                  <circle cx={13} cy={HEADER_HEIGHT + 9} r={3.5} fill="none"
                    stroke={searchOpen ? '#7c3aed' : '#64748b'} strokeWidth={1.4} />
                  <line x1={15.5} y1={HEADER_HEIGHT + 11.5} x2={18.5} y2={HEADER_HEIGHT + 14.5}
                    stroke={searchOpen ? '#7c3aed' : '#64748b'} strokeWidth={1.6} strokeLinecap="round" />
                </g>

                {/* RLS badge — top-right of the type bar. Click opens the RLS configuration dialog. */}
                {onOpenRLS && (
                  <g
                    onClick={(e) => { e.stopPropagation(); onOpenRLS(tableName); }}
                    style={_hs22}
                  >
                    <title>{rlsTable === tableName ? 'Row-level security enabled — click to configure' : 'Configure row-level security'}</title>
                    <rect
                      x={TABLE_WIDTH - 38} y={HEADER_HEIGHT + 3}
                      width={32} height={14} rx={7}
                      fill={rlsTable === tableName ? '#7c3aed' : '#fff'}
                      fillOpacity={rlsTable === tableName ? 1 : 0.7}
                      stroke={rlsTable === tableName ? '#7c3aed' : '#cbd5e1'}
                      strokeWidth={1}
                    />
                    <text
                      x={TABLE_WIDTH - 22} y={HEADER_HEIGHT + 13}
                      textAnchor="middle" fontSize={8}
                      fill={rlsTable === tableName ? '#fff' : '#64748b'} fontWeight={700}
                      style={_hs23}
                    >RLS</text>
                  </g>
                )}

                {/* Field search — HTML in a foreignObject, so it is a real
                    input; mousedown stays here instead of panning the canvas. */}
                {searchOpen && (
                  <foreignObject x={0} y={HEADER_HEIGHT + TYPE_BAR_HEIGHT} width={TABLE_WIDTH} height={SEARCH_HEIGHT}>
                    <div style={searchRow} onPointerDown={(e) => e.stopPropagation()}>
                      <input
                        type="text"
                        autoFocus
                        value={columnSearch[tableName] || ''}
                        onChange={(e) => setColumnSearch((prev) => ({ ...prev, [tableName]: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === 'Escape') toggleSearch(tableName); }}
                        placeholder="Search fields…"
                        aria-label={`Field search of ${tableName}`}
                        style={searchInput}
                      />
                      {query && <span style={searchCount}>{matches.length}</span>}
                      {onFlagColumns && matches.length > 0 && [['dimension', 'D', 'dimensions'], ['measure', 'M', 'measures']].map(([role, letter, plural]) => {
                        const on = allFlagged({ dimensions, measures }, matches, role);
                        return (
                          <button
                            key={role}
                            type="button"
                            onClick={() => onFlagColumns(matches, role)}
                            aria-pressed={on}
                            title={on
                              ? `All ${matches.length} matching fields are ${plural} — click to unflag them`
                              : `Flag the ${matches.length} matching fields as ${plural}`}
                            style={flagAllBtn(ROLE_COLORS[role], on)}
                          >
                            {letter} all
                          </button>
                        );
                      })}
                    </div>
                  </foreignObject>
                )}
                {query && matches.length === 0 && (
                  <text x={TABLE_WIDTH / 2} y={top + ROW_HEIGHT / 2 + 4} textAnchor="middle" fontSize={10} fill="#94a3b8"
                    style={_hs14}>
                    No matching field
                  </text>
                )}

                {/* Columns */}
                {visibleCols.map((col, ci) => {
                  const cy = top + ci * ROW_HEIGHT + ROW_HEIGHT / 2;
                  const isDim = isDimension(tableName, col.column_name);
                  const isMeas = isMeasure(tableName, col.column_name);
                  // Effective type respects per-column overrides (columnTypes prop).
                  // Override → 'date' / 'number' / 'string' / 'boolean'. Without
                  // override we infer from the native data_type.
                  const overrideKey = `${tableName}.${col.column_name}`;
                  const overrideRaw = columnTypes && columnTypes[overrideKey];
                  // Normalise: entries can be either a plain type string or
                  // an object { type, format } once a date format is set.
                  const overrideType = !overrideRaw
                    ? null
                    : (typeof overrideRaw === 'string' ? overrideRaw : overrideRaw.type);
                  const isOverridden = !!overrideType;
                  const isDate = overrideType ? overrideType === 'date' : isDateType?.(col.data_type);
                  const displayType = overrideType || col.data_type;
                  const isKey = keyRank(col.column_name) < 2; // id*/pk*/fk* — icon + bold + top of the list
                  // Column type fits the sample poorly (< 95%). A live "Test"
                  // this session wins; otherwise fall back to the flag persisted
                  // on the dimension at the last save, so the ⚠ survives
                  // reopening the model editor. `type === normOverride` skips a
                  // stale signal for a type the user has since changed away from.
                  const normOverride = overrideType === 'number' ? 'decimal' : overrideType;
                  const vres = validationResults?.[overrideKey];
                  const savedWarn = dimensions?.find(
                    (d) => d.table === tableName && d.column === col.column_name)?.typeWarning;
                  let typeMismatch = false;
                  let mismatchRatio = 0;
                  if (vres && !vres.error && vres.type === normOverride && typeof vres.validRatio === 'number') {
                    typeMismatch = vres.validRatio < 0.95;
                    mismatchRatio = vres.validRatio;
                  } else if (savedWarn && savedWarn.type === normOverride && typeof savedWarn.ratio === 'number') {
                    typeMismatch = true;
                    mismatchRatio = savedWarn.ratio;
                  }

                  return (
                    <g key={col.column_name}>
                      {(isDim || isMeas) && (
                        <rect x={1} y={top + ci * ROW_HEIGHT} width={TABLE_WIDTH - 2} height={ROW_HEIGHT}
                          fill={isDim && isDate ? '#fef3c7' : isDim ? '#f5f3ff' : '#f0fdf4'} />
                      )}
                      {/* Key icon for id/pk/fk columns */}
                      {isKey && (
                        <text x={8} y={cy + 4} fontSize={9} fill="#f59e0b">K</text>
                      )}
                      {(() => {
                        const NAME_MAX = isKey ? 16 : 17;
                        const TYPE_MAX = 10;
                        const truncate = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s);
                        const nameTruncated = (col.column_name || '').length > NAME_MAX;
                        // Click on the type label opens the override popover at
                        // the click coordinates. The popover lives outside the
                        // SVG (HTML overlay) so it can host a normal <select>.
                        const onTypeClick = (e) => {
                          if (!onColumnTypeChange) return;
                          e.stopPropagation();
                          setTypePopover({
                            table: tableName,
                            column: col.column_name,
                            dataType: col.data_type,
                            screenX: e.clientX,
                            screenY: e.clientY,
                          });
                        };
                        return (
                          <>
                            <text x={isKey ? 18 : 8} y={cy + 4} fontSize={11} fill="#334155" style={{ fontWeight: isKey ? 600 : 400 }}>
                              {truncate(col.column_name, NAME_MAX)}
                              {nameTruncated && <title>{col.column_name}</title>}
                            </text>
                            <text
                              x={TABLE_WIDTH - (isDate ? 56 : 48)}
                              y={cy + 4}
                              fontSize={9}
                              fill={typeMismatch ? '#dc2626' : isOverridden ? '#7c3aed' : isDate ? '#d97706' : '#94a3b8'}
                              fontWeight={typeMismatch || isOverridden ? 700 : 400}
                              textAnchor="end"
                              style={{ cursor: onColumnTypeChange ? 'pointer' : 'default' }}
                              onClick={onTypeClick}
                            >
                              {typeMismatch ? '⚠ ' : ''}{isOverridden ? '✎ ' : isDate ? '📅 ' : '✎ '}{truncate(displayType, TYPE_MAX)}
                              <title>{typeMismatch
                                ? `⚠ Only ${Math.round(mismatchRatio * 100)}% of sampled rows match the "${normOverride}" type\nClick to change the type / re-test`
                                : isOverridden
                                ? `Override active: ${displayType}\nNative: ${col.data_type}\nClick to change`
                                : `Native type: ${col.data_type}\nClick to force another type / format`}</title>
                            </text>
                          </>
                        );
                      })()}

                      {/* D / M buttons. The letters are 9px wide: a transparent
                          cell the height of the row behind each is what a finger
                          actually hits. */}
                      <rect x={TABLE_WIDTH - 40} y={cy - ROW_HEIGHT / 2} width={14} height={ROW_HEIGHT} fill="transparent"
                        style={_hs24} onClick={(e) => { e.stopPropagation(); onAddDimension(tableName, col); }} />
                      <rect x={TABLE_WIDTH - 26} y={cy - ROW_HEIGHT / 2} width={14} height={ROW_HEIGHT} fill="transparent"
                        style={_hs25} onClick={(e) => { e.stopPropagation(); onAddMeasure(tableName, col); }} />
                      <text x={TABLE_WIDTH - 36} y={cy + 4} fontSize={9}
                        fill={isDim ? '#7c3aed' : '#cbd5e1'} fontWeight={700}
                        style={_hs24}
                        onClick={(e) => { e.stopPropagation(); onAddDimension(tableName, col); }}>
                        D
                      </text>
                      {/* Any column can be a measure: a number sums, the
                          others take their max (count and min on offer). */}
                      <text x={TABLE_WIDTH - 22} y={cy + 4} fontSize={9}
                        fill={isMeas ? '#16a34a' : '#cbd5e1'} fontWeight={700}
                        style={_hs25}
                        onClick={(e) => { e.stopPropagation(); onAddMeasure(tableName, col); }}>
                        M
                      </text>

                      {/* Left dot */}
                      <circle cx={0} cy={cy} r={COL_DOT_RADIUS} fill="#fff" stroke="#94a3b8" strokeWidth={1.5}
                        style={_hs26} data-table={tableName} data-column={col.column_name}
                        onPointerDown={(e) => handleColumnDotDown(e, tableName, col.column_name, 'left')} />
                      {/* Right dot */}
                      <circle cx={TABLE_WIDTH} cy={cy} r={COL_DOT_RADIUS} fill="#fff" stroke="#94a3b8" strokeWidth={1.5}
                        style={_hs27} data-table={tableName} data-column={col.column_name}
                        onPointerDown={(e) => handleColumnDotDown(e, tableName, col.column_name, 'right')} />
                      {/* The dots are 12px across; a fingertip is not. A wider,
                          invisible ring around each starts the same join. */}
                      <circle cx={0} cy={cy} r={DOT_HIT_RADIUS} fill="transparent"
                        style={_hs26} onPointerDown={(e) => handleColumnDotDown(e, tableName, col.column_name, 'left')} />
                      <circle cx={TABLE_WIDTH} cy={cy} r={DOT_HIT_RADIUS} fill="transparent"
                        style={_hs27} onPointerDown={(e) => handleColumnDotDown(e, tableName, col.column_name, 'right')} />
                    </g>
                  );
                })}

                {/* Expand/collapse toggle */}
                {showToggle && (
                  <g
                    onClick={(e) => { e.stopPropagation(); toggleExpand(tableName); }}
                    style={_hs28}
                  >
                    <rect
                      x={1}
                      y={top + visibleCols.length * ROW_HEIGHT}
                      width={TABLE_WIDTH - 2}
                      height={toggleHeight}
                      fill="#f8fafc"
                      rx={0}
                    />
                    <text
                      x={TABLE_WIDTH / 2}
                      y={top + visibleCols.length * ROW_HEIGHT + 16}
                      textAnchor="middle"
                      fontSize={10}
                      fill="#7c3aed"
                      fontWeight={600}
                    >
                      {expanded ? '▲ Collapse' : `▼ Show ${hiddenCount} more columns`}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

        </g>
      </svg>

      <ColumnTypePopover
        typePopover={typePopover}
        setTypePopover={setTypePopover}
        columnTypes={columnTypes}
        validatingColumn={validatingColumn}
        validationResults={validationResults}
        onColumnTypeChange={onColumnTypeChange}
        onValidateColumnType={onValidateColumnType}
      />
    </div>
  );
}

// Same colours as the D / M tags of the rows.
const ROLE_COLORS = { dimension: '#7c3aed', measure: '#16a34a' };
// The card is white in every theme, so its search is too.
const searchRow = {
  height: SEARCH_HEIGHT, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 4,
  padding: '3px 6px', borderBottom: '1px solid #e2e8f0', background: '#fff',
};
const searchInput = {
  flex: 1, minWidth: 0, height: 19, boxSizing: 'border-box', padding: '0 6px',
  fontSize: 11, color: '#334155', background: '#f8fafc',
  border: '1px solid #e2e8f0', borderRadius: 4, outline: 'none', userSelect: 'text',
};
const searchCount = { fontSize: 10, color: '#94a3b8' };
const flagAllBtn = (color, on) => ({
  height: 19, padding: '0 5px', fontSize: 9, fontWeight: 700, borderRadius: 4, cursor: 'pointer',
  border: `1px solid ${color}`, background: on ? color : '#fff', color: on ? '#fff' : color,
  whiteSpace: 'nowrap',
});

const zoomBtn = {
  width: 28, height: 28, border: '1px solid var(--border-default)', borderRadius: 4,
  background: 'var(--bg-panel)', cursor: 'pointer', fontSize: 16, fontWeight: 600,
  color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center',
};

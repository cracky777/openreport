import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { useNavigate, useLocation, Navigate } from 'react-router-dom';
import { TbEye, TbHelp, TbX } from 'react-icons/tb';
import RobotHead from '../RobotHead';
import api from '../../utils/api';
import Tour from '../Tour/Tour';
import { useFirstVisitTour } from '../../hooks/useFirstVisitTour';
import { useAuth } from '../../hooks/useAuth';
import { useGraph } from '../../hooks/graphContext';
import { useTheme } from '../../hooks/useTheme';
import { usePermissions } from '../../hooks/usePermissions';
import { useIsCompact } from '../../hooks/useMediaQuery';
import { TopbarSwitcher } from '../../cloud';
import Datasources from '../../pages/Datasources';
import Models from '../../pages/Models';
import Dashboard from '../../pages/Dashboard';
import StepNav from './StepNav';
import JoinLayer from './JoinLayer';
import WorkspacePicker from './WorkspacePicker';
import UserMenu from './UserMenu';
import { useModeSlide } from '../../hooks/useModeSlide';
import { saveUiMode } from '../../utils/uiMode';
import RoleChoice from '../Welcome/RoleChoice';
import { STEPS } from './steps';
import AssistantStrip from '../Ask/AssistantStrip';
import { canStartPan, resist, panOutcome, PAN_THRESHOLD } from '../../utils/dragPan';

// Shared chrome for the three journey stages (Sources → Models → Reports).
// It owns what used to be the Dashboard header — logo, cloud org switcher,
// stage switcher and the user menu — so the three stages read as one screen
// instead of three unrelated pages.
//
// `step` is the stage key and the only part that swaps. The user menu stays
// pinned top-right and holds the doors that are about the account rather
// than the journey: Alerts, Admin, the cloud Platform link, API tokens.
export default function AppShell({ step }) {
  const navigate = useNavigate();
  const { search, state: navState } = useLocation();
  const { user, updateUser } = useAuth();
  const { resolved: themeResolved } = useTheme();
  const logoSrc = themeResolved === 'dark' ? '/logo-dark.png' : '/logo.png';

  // The journey's lists live above the router so that moving between stages
  // does not refetch them. Coming back from an editor is another matter — a
  // model saved or renamed, a report created or deleted: this shell was
  // unmounted meanwhile, and what it would show is out of date. Mounting again
  // is that return; the very first mount is the provider's own initial load.
  const { refresh: refreshGraph, loading: graphLoading } = useGraph();
  const firstLoadRef = useRef(graphLoading);
  useEffect(() => { if (!firstLoadRef.current) refreshGraph(); }, [refreshGraph]);

  // Nav-level gates only. Stages that care about a specific workspace keep
  // their own usePermissions call — that one needs the selected workspace,
  // which the shell has no business knowing.
  const { canEditOrg } = usePermissions(null, user, null);

  // Whether this account has the assistant, or may set one up for itself.
  const [askAvailable, setAskAvailable] = useState(false);
  // Whether the assistant answers this account right now (null: not known yet).
  const [aiEnabled, setAiEnabled] = useState(null);
  // The Assistant bar slides Chat in: questions about data are asked there
  // (Jonathan: Chat replaces the panel's Your data tab). Help is its own page.
  const slideTo = useModeSlide();
  useEffect(() => {
    api.get('/ai/status')
      .then((res) => {
        setAskAvailable(!!res.data.enabled || res.data.reason === 'setup');
        setAiEnabled(!!res.data.enabled);
      })
      .catch(() => setAiEnabled(false));
  }, []);
  // Sources and Models are org-editor territory, same rule the old nav used.
  const stepAllowed = (key) => (key === 'reports' ? true : canEditOrg);

  // Every stage stays mounted side by side on one ribbon; changing step slides
  // the ribbon rather than swapping what is rendered. Its neighbours therefore
  // peek in from the edges, which is what lets a join end on a real card in the
  // next column instead of running off into nothing.
  const visibleSteps = STEPS.filter((s) => stepAllowed(s.key));
  const index = Math.max(0, visibleSteps.findIndex((s) => s.key === step));

  const compact = useIsCompact();

  // The tour of the app on arrival (Reports, wide screens): where the data
  // comes in, where reports are made, where to ask. Account menu → Show me
  // around replays it.
  // First arrival, never picked a side: Build or Chat is asked before anything
  // else (components/Welcome/RoleChoice) — only when the assistant answers,
  // Chat is nothing without it. The tour waits for the answer.
  const choosing = step === 'reports' && !!user && !user.ui_mode && aiEnabled === true && navState?.mode !== 'build';
  const chooseMode = (mode) => {
    if (mode === 'chat') return slideTo('chat');
    saveUiMode('build');
    updateUser({ ui_mode: 'build' });
    return undefined;
  };
  const homeTour = useFirstVisitTour('home', user?.id, step === 'reports' && !compact && !graphLoading && aiEnabled !== null && !choosing);
  const tourSteps = canEditOrg ? HOME_TOUR : HOME_TOUR.filter((t) => VIEWER_TOUR.has(t.target));

  const viewportRef = useRef(null);
  // The viewport node itself, not a mount-time read: the shell may first render
  // without it (the redirect to Chat) or get a new one (the layout around it
  // changed), and a size measured on no node left every stage 0 px wide.
  const [viewportNode, setViewportNode] = useState(null);
  const attachViewport = useCallback((el) => { viewportRef.current = el; setViewportNode(el); }, []);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = viewportNode;
    if (!el) return undefined;
    const read = () => setViewport({ width: el.clientWidth, height: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewportNode]);
  const { width: viewportWidth, height: viewportHeight } = viewport;

  // One scroll for the whole ribbon means a stage inherits wherever the last
  // one was left — you arrive on Reports already scrolled past its first card.
  // Each stage starts at its top, the way it did when each owned its scroll.
  useLayoutEffect(() => { if (viewportRef.current) viewportRef.current.scrollTop = 0; }, [step]);

  // A highlight greys cards out without moving them, so its branch can sit far
  // down a long column. Bring its first card into view — once per highlight or
  // stage, never again while the user scrolls. The cards and their grey can
  // land after this runs (the graph still loading), hence the wait for them;
  // no greyed card means nothing to single out, so nothing to reveal yet.
  const focusKey = new URLSearchParams(search).get('focus');
  useEffect(() => {
    const vp = viewportRef.current;
    if (!focusKey || !vp) return undefined;
    const reveal = () => {
      const panel = vp.querySelector('[data-stage-panel][aria-current="page"]');
      if (!panel?.querySelector('[data-journey-dim]')) return false;
      const card = panel.querySelector('[data-join-anchor]:not([data-journey-dim])');
      if (!card) return false;
      const v = vp.getBoundingClientRect();
      const r = card.getBoundingClientRect();
      if (r.top < v.top || r.bottom > v.bottom) {
        vp.scrollTo({ top: vp.scrollTop + r.top - v.top - 24, behavior: 'smooth' });
      }
      return true;
    };
    if (reveal()) return undefined;
    const mo = new MutationObserver(() => { if (reveal()) mo.disconnect(); });
    mo.observe(vp, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-journey-dim'] });
    const giveUp = setTimeout(() => mo.disconnect(), 3000);
    return () => { mo.disconnect(); clearTimeout(giveUp); };
  }, [focusKey, step]);

  // A click anywhere else lets go of the highlight. What walks the journey
  // keeps it: the names and counts on the joins (they set it), the crumb (it
  // edits it), the stage switcher and the peeking columns (the same branch,
  // seen from another stage).
  // Where the click landed is read on the way down, before any handler runs: a
  // crumb option picked is gone from the page by the time the click bubbles up.
  // What to do is decided on the way up, after React's handlers, so a click
  // that already navigated away — opening a model — has nothing left to clear.
  useEffect(() => {
    if (!focusKey) return undefined;
    let keep = false;
    const onDown = (e) => {
      keep = !!e.target.closest?.('[data-join-layer] button, [data-keeps-highlight], [data-stage-panel][data-peek]');
    };
    const onUp = () => {
      if (keep) return;
      const params = new URLSearchParams(window.location.search);
      if (!params.has('focus')) return;
      params.delete('focus');
      const rest = params.toString();
      navigate(window.location.pathname + (rest ? `?${rest}` : ''));
    };
    document.addEventListener('click', onDown, true);
    document.addEventListener('click', onUp);
    return () => {
      document.removeEventListener('click', onDown, true);
      document.removeEventListener('click', onUp);
    };
  }, [focusKey, navigate]);

  // The active column is inset by PEEK on both sides, and that inset is exactly
  // what its neighbours show through.
  //
  // On a phone there is no room to spend on that inset, and MIN_COLUMN is wider
  // than the screen: the column would be clipped on the right while the peek ate
  // the left edge, cutting the stage in half. Compact drops the peek and lets the
  // column be exactly the viewport — the header's stage switcher is then the only
  // way between stages, which is what it is there for.
  const peek = compact ? 0 : PEEK;
  const columnWidth = compact
    ? Math.max(1, viewportWidth)
    : Math.max(MIN_COLUMN, viewportWidth - 2 * PEEK);
  const offset = peek - index * columnWidth;

  // The overview: every stage at once, shrunk to fit the screen with its joins
  // drawn, to see the whole journey — then a click on a column works in it.
  // Columns are laid out narrower than a stage's own (cards reflow), so the
  // shrink stays readable. Not on a phone: there is no room to shrink into.
  const [overview, setOverview] = useState(false);
  const overviewOn = overview && !compact;
  const overviewScale = Math.min(1, viewportWidth / (OVERVIEW_COLUMN * visibleSteps.length));
  const overviewInset = Math.max(0, (viewportWidth - OVERVIEW_COLUMN * visibleSteps.length * overviewScale) / 2);
  // A scaled box keeps its layout height: the frame around the ribbon takes the
  // shrunk height instead, so the page scrolls what shows and no more.
  const ribbonRef = useRef(null);
  const [ribbonHeight, setRibbonHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ribbonRef.current;
    if (!el) return undefined;
    const read = () => setRibbonHeight(el.offsetHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!overviewOn) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOverview(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [overviewOn]);

  // The ribbon slides only when the user moves from one stage to another in
  // this shell. Arriving from another page mounts the shell, and the ribbon
  // then settles several times on its own — the viewport gets measured, the
  // permissions arrive and Sources / Models join the ribbon — each of which
  // used to play the slide, as if the user had come from the stage before.
  // Decided while rendering, so the commit that moves the ribbon already
  // carries the transition.
  // Leaving the overview for another stage is a jump, not a move: the whole
  // journey is already on screen, and sliding out of it replays a zoom nobody
  // asked for. The router brings the new stage in a later, lower-priority
  // render; closing the overview right away showed the OLD stage for a frame
  // in between, which read as an animation. So the overview stays up until the
  // new stage is actually here, and both change in the same render.
  const [shownStep, setShownStep] = useState(step);
  const [sliding, setSliding] = useState(false);
  const [jumpTo, setJumpTo] = useState(null);
  // How far the ribbon is pulled sideways by a drag on the background. Kept
  // after a release that changes stage until the new stage arrives, so the
  // slide starts from where the hand left it rather than jumping back first.
  const [dragDx, setDragDx] = useState(0);
  if (step !== shownStep) {
    setShownStep(step);
    setDragDx(0);
    setSliding(!jumpTo);
    if (jumpTo) { setJumpTo(null); setOverview(false); }
  }
  const leaveOverview = (target) => {
    if (overviewOn && target && target !== step) setJumpTo(target);
    else setOverview(false);
  };
  const endSlide = (e) => { if (e.target === e.currentTarget) setSliding(false); };
  // A move that changes nothing on screen fires no transitionend; left on,
  // the next settle would slide.
  useEffect(() => {
    if (!sliding) return undefined;
    const t = setTimeout(() => setSliding(false), SLIDE_MS + 150);
    return () => clearTimeout(t);
  }, [sliding, step]);

  // Following a join focuses the relation's parent and moves to the stage the
  // click points at. Walking back up from a model focuses the model itself: one
  // reading several files hangs from all of them, and focusing the source whose
  // name was clicked lit only that one of its arrows.
  const follow = ({ dir, noun, id, childId }) => {
    const target = dir === 'down'
      ? (noun === 'model' ? 'models' : 'reports')
      : (noun === 'model' ? 'sources' : 'models');
    leaveOverview(target);
    const stage = noun === 'model' ? 'sources' : 'models';
    const down = noun === 'model' ? '/models' : '/';
    const up = noun === 'model' ? '/datasources' : '/models';
    if (dir === 'up' && noun === 'model' && childId) navigate(`${up}?focus=models:${childId}`);
    else navigate(`${dir === 'down' ? down : up}?focus=${stage}:${id}`);
  };

  // The focus spans the journey, so it survives the stage switcher — otherwise
  // stepping one stage over would silently drop it. The crumb, shown on every
  // stage while it is set, is the way out.
  const go = (key) => {
    leaveOverview(key);
    const target = STEPS.find((s) => s.key === key);
    if (target) navigate(target.path + search);
  };

  // Grabbing the background moves the journey with the mouse (utils/dragPan):
  // up and down scrolls, sideways pulls the neighbouring stage in and, past a
  // fifth of a column or with a flick, goes there. Mouse only — a finger
  // already scrolls, and the stage switcher is there on a phone.
  const onPanStart = (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const vp = viewportRef.current;
    if (!vp || !canStartPan(e.target)) return;
    const sideways = !overviewOn && !compact && visibleSteps.length > 1;
    const count = visibleSteps.length;
    const p = { x: e.clientX, y: e.clientY, top: vp.scrollTop, moved: false, dx: 0, lastX: e.clientX, lastT: e.timeStamp, v: 0 };
    const root = document.documentElement;
    const move = (ev) => {
      const dx = ev.clientX - p.x;
      const dy = ev.clientY - p.y;
      if (!p.moved) {
        if (Math.hypot(dx, dy) < PAN_THRESHOLD) return;
        p.moved = true;
        root.style.cursor = 'grabbing';
        root.style.userSelect = 'none';
        window.getSelection?.()?.removeAllRanges();
      }
      ev.preventDefault();
      vp.scrollTop = p.top - dy;
      if (!sideways) return;
      const dt = ev.timeStamp - p.lastT;
      if (dt > 0) p.v = (ev.clientX - p.lastX) / dt;
      p.lastX = ev.clientX;
      p.lastT = ev.timeStamp;
      p.dx = resist(dx, { atStart: index === 0, atEnd: index === count - 1 });
      setDragDx(p.dx);
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!p.moved) return;
      root.style.cursor = '';
      root.style.userSelect = '';
      // The click that ends a drag is no click: a peeking column or a card
      // under the mouse would otherwise take it.
      const swallow = (ce) => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      if (!sideways) return;
      // A hand that stopped before letting go did not flick.
      const v = ev.type === 'pointerup' && ev.timeStamp - p.lastT < 100 ? p.v : 0;
      const dir = ev.type === 'pointerup' ? panOutcome(p.dx, v, columnWidth, index, count) : 0;
      if (dir) go(visibleSteps[index + dir].key);
      else { setSliding(true); setDragDx(0); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // Alt+← / Alt+→ walk the journey. Plain arrows are left alone — they belong
  // to whatever the user is typing in or scrolling.
  useEffect(() => {
    const onKey = (e) => {
      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      const visible = STEPS.filter((s) => stepAllowed(s.key));
      const at = visible.findIndex((s) => s.key === step);
      if (at === -1) return;
      const next = visible[at + (e.key === 'ArrowRight' ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      navigate(next.path + search);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // Build or Chat (hooks/useModeSlide): an account on Chat opens on the chat
  // home — unless it is sliding back to Build right now. Decided here, after
  // the hooks, and not by a wrapper around the route: the three stages must
  // stay one mounted shell for the ribbon to slide between them.
  if (step === 'reports' && user?.ui_mode === 'chat' && navState?.mode !== 'build') return <Navigate to="/chat" replace />;

  // The assistant runs the full height of the screen, header included: the
  // header and the stages share the column on its left.
  return (
    <div style={screenStyle}>
    <div style={shellStyle}>
      <header style={compact ? headerCompactStyle : headerStyle}>
        {/* One row on a wide screen, two on a phone. `display: contents` lets
            the same children lay out directly in the header when there is room,
            so the desktop header is untouched rather than reimplemented. */}
        <div style={compact ? headerTopRowStyle : contentsStyle}>
          <div style={leftGroup}>
            {/* The wordmark eats a third of a phone screen; the mark alone
                carries the same identity for a tenth of the room. */}
            <img
              src={compact ? '/favicon.png' : logoSrc}
              alt="Open Report"
              style={compact ? logoMarkStyle : logoStyle}
            />
            <WorkspacePicker canCreate={canEditOrg} />
          </div>

          {!compact && (
            <div style={centerGroup} data-keeps-highlight="">
              {/* The overview is no stage: none shows as the current one. */}
              <StepNav current={overviewOn ? null : step} onGo={go} allowed={stepAllowed} />
              {/* One stage (a viewer's Reports) has no journey to look over. */}
              {visibleSteps.length > 1 && (
                <button
                  type="button"
                  onClick={() => setOverview((v) => !v)}
                  style={overviewBtnStyle(overviewOn)}
                  title={overviewOn ? 'Back to the stage (Esc)' : 'Overview: sources, models and reports at once, with their joins'}
                  aria-label="Overview"
                  aria-pressed={overviewOn}
                >
                  <TbEye size={16} />
                </button>
              )}
            </div>
          )}

          <nav style={rightGroup}>
          {/* The user guide, with the Help assistant beside it when the
              account has the assistant. */}
          <button onClick={() => navigate('/help')} style={askBtnStyle(false, compact)}
            title={askAvailable ? 'Help: the user guide, and the assistant to ask how to do anything' : 'Help: the user guide'} aria-label="Help"
            data-tour="home-help">
            <TbHelp size={16} />{!compact && <span>Help</span>}
          </button>
          {/* On a wide screen the Assistant bar on the right slides Chat in;
              a narrow one has no room for that bar. */}
          {askAvailable && compact && (
            <button onClick={() => slideTo('chat')} style={askBtnStyle(false, compact)} title="Open the chat" aria-label="Assistant">
              <RobotHead size={17} />
            </button>
          )}
          {/* CLOUD-HOOK: the org switcher sits with the account controls, left
              of the user pill — which org you are in is a question about who
              you are, not about where you are in the journey. Null in OSS. */}
          {TopbarSwitcher && <TopbarSwitcher />}

          <UserMenu compact={compact} where={step || ''} onShowAround={!compact && step === 'reports' ? () => homeTour.start() : null} />
          </nav>
        </div>

        {/* Second row: the stage switcher gets the full width to itself, which
            is the only way three labelled stages fit on a phone. */}
        {compact && (
          <div style={stepNavRowStyle} data-keeps-highlight="">
            <StepNav current={step} onGo={go} allowed={stepAllowed} compact />
          </div>
        )}
      </header>

      {/* While a move is in flight both stages ride one ribbon and slide as a
          single block, so their relative positions hold still and JoinLayer can
          run a curve from a card in one column to its target in the other. */}
      <div style={bodyRowStyle}>
      <div ref={attachViewport} style={viewportStyle} aria-live="polite" onPointerDown={onPanStart}>
        <div style={overviewOn ? { height: ribbonHeight * overviewScale, overflow: 'hidden' } : undefined}>
        {/* JoinLayer lives on the ribbon, alongside the columns it links. It
            measures against its own parent, and that parent has to be the
            element the cards move with — measured against the still viewport,
            a sliding card would drift away from its curve on every frame. */}
        <div
          ref={ribbonRef}
          data-journey-ribbon=""
          data-overview={overviewOn ? '' : undefined}
          style={{
            ...ribbonStyle,
            width: (overviewOn ? OVERVIEW_COLUMN : columnWidth) * visibleSteps.length,
            // A short stage still has to fill the screen; a tall one grows the
            // ribbon and, with it, the viewport's scrollbar.
            minHeight: (overviewOn ? viewportHeight / overviewScale : viewportHeight) || undefined,
            transform: overviewOn ? `translateX(${overviewInset}px) scale(${overviewScale})` : `translateX(${offset + dragDx}px)`,
            transformOrigin: '0 0',
            transition: sliding ? ribbonStyle.transition : 'none',
          }}
          onTransitionEnd={endSlide}
          onTransitionCancel={endSlide}
        >
          {visibleSteps.map((s) => {
            // In the overview every column is a way into its stage.
            const peeking = !compact && (overviewOn || s.key !== step);
            return (
            <div
              key={s.key}
              // La bande qui dépasse d'un côté ou de l'autre est la façon la
              // plus directe d'aller à l'étape voisine : on clique là où elle
              // se trouve. Sur un écran étroit il n'y a pas de bande, et le
              // sélecteur du haut reste la seule voie.
              onClick={peeking ? () => go(s.key) : undefined}
              title={peeking ? `Go to ${s.label}` : undefined}
              style={{
                ...panelStyle,
                width: overviewOn ? OVERVIEW_COLUMN : columnWidth,
                ...(peeking ? { cursor: 'pointer' } : null),
                // Les trois colonnes font un seul ensemble : chacune se rend
                // tout entière, et c'est la plus longue qui donne sa hauteur au
                // ruban. On peut donc parcourir le graphe complet.
                //
                // La colonne voisine était auparavant coupée à un écran, pour
                // que la colonne en cours seule décide de la longueur de
                // défilement. Mais une carte coupée n'est pas à l'écran, et la
                // couche de liens ne trace rien vers une carte absente : passé
                // une liste d'un écran, des relations bien réelles n'avaient
                // plus aucun trait. Vu de l'utilisateur, « ce modèle a deux
                // rapports et je ne vois qu'une ligne » — et c'était vrai.
                // Défiler un peu plus loin coûte moins cher que de perdre la
                // moitié du parcours.
                // Neighbours are legible enough to show where a join lands,
                // quiet enough not to compete with the column in focus.
                opacity: overviewOn || s.key === step ? 1 : 0.45,
                transition: sliding ? panelStyle.transition : 'none',
              }}
              data-stage-panel=""
              data-peek={s.key === step ? undefined : ''}
              aria-label={s.label}
              aria-current={!overviewOn && s.key === step ? 'page' : undefined}
            >
              {/* Une carte dont quatre-vingt-seize pixels dépassent n'est pas
                  cliquable de façon fiable : viser son bouton de suppression
                  tient du hasard. La bande ne transmet donc plus le clic à ce
                  qu'elle montre — elle mène à l'étape, ce qui est la seule
                  chose qu'on puisse vouloir y faire. */}
              <div style={{ ...stageBoxStyle, ...(peeking ? { pointerEvents: 'none' } : null), ...(overviewOn ? overviewGutter : null) }}>
                <Stage step={s.key} />
              </div>
            </div>
            );
          })}
          {/* A join is a curve between two cards in ADJACENT columns. Compact
              shows one column at a time, so every curve would run to a card
              parked off-screen — drawing arrowheads, "+" affordances and target
              labels over the cards that are on screen. Nothing to link here. */}
          {!compact && <JoinLayer onFollow={follow} overview={overviewOn} />}
        </div>
        </div>
      </div>
      {homeTour.open && <Tour steps={tourSteps} onClose={homeTour.close} />}
      {choosing && <RoleChoice onChoose={chooseMode} />}
      </div>

    </div>
    {askAvailable && !compact && (
      <AssistantStrip onOpen={() => slideTo('chat')} tour="home-assistant" title="Open the chat: ask the assistant, drop your files" />
    )}
    </div>
  );
}

// The shell renders the stages itself rather than taking them as children:
// during a move it must re-render the stage being left, and it can do that
// from its name alone.
const STAGE_COMPONENTS = { sources: Datasources, models: Models, reports: Dashboard };

function Stage({ step }) {
  const Component = STAGE_COMPONENTS[step];
  return Component ? <Component /> : null;
}

const screenStyle = { height: 'var(--app-h)', display: 'flex', backgroundColor: 'var(--bg-app)' };
const shellStyle = { flex: 1, minWidth: 0, height: 'var(--app-h)', display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg-app)' };
const headerStyle = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16,
  padding: '10px 20px', backgroundColor: 'var(--bg-panel)',
  borderBottom: '1px solid var(--border-default)', flexShrink: 0,
};
// Compact header: two stacked rows, and tighter padding — 20px of side gutter
// is a twentieth of a phone screen.
const headerCompactStyle = {
  ...headerStyle, display: 'flex', flexDirection: 'column',
  alignItems: 'stretch', gap: 8, padding: '8px 12px',
};
const headerTopRowStyle = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, minWidth: 0,
};
// Wide screens: the wrapper disappears from the layout so the header's own flex
// sees logo / switcher / nav as its direct children, exactly as before.
const contentsStyle = { display: 'contents' };
// The switcher can still outgrow a very narrow phone; let it scroll rather than
// squeeze its labels into ellipses.
const stepNavRowStyle = {
  display: 'flex', justifyContent: 'center',
  overflowX: 'auto', scrollbarWidth: 'none',
};
const centerGroup = { display: 'flex', alignItems: 'center', gap: 6 };
const leftGroup = { display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 };
const rightGroup = { display: 'flex', alignItems: 'center', gap: 6, flex: 1, justifyContent: 'flex-end' };
const logoStyle = { height: 28 };
const logoMarkStyle = { height: 26, width: 26, objectFit: 'contain', flexShrink: 0 };
// The viewport clips the stages sideways while they slide, and owns the vertical
// scroll. Scrolling used to belong to each column, which put the scrollbar at
// the column's edge — a good 100px short of the window, floating in the middle
// of the screen. Here it sits against the right edge, where a scrollbar belongs.
// `scrollbar-gutter` reserves its strip up front so a list crossing the
// one-screen mark doesn't narrow the columns as it appears.
// The journey and the assistant side by side: opening the panel narrows the
// journey instead of covering it.
const bodyRowStyle = { flex: 1, minHeight: 0, display: 'flex' };
const viewportStyle = {
  flex: 1, position: 'relative', minHeight: 0, minWidth: 0,
  overflowX: 'hidden', overflowY: 'auto', scrollbarGutter: 'stable',
};
// Twice the viewport, two equal panels: sliding it by -50% swaps one column
// for the next in a single motion.
// How much of each neighbour shows past the active column.
const PEEK = 96;
// --stage-ms in index.css.
const SLIDE_MS = 420;
const MIN_COLUMN = 360;
// Column width in the overview, before the shrink, and the gutter each column
// keeps on both sides: the stages' cards fill their column, and a join's tally
// and origin label need room between two columns.
const OVERVIEW_COLUMN = 760;
const overviewGutter = { padding: '0 72px' };
// Relative, not absolute: the ribbon has to take the height of its tallest
// column so the viewport has something to scroll. It stays the positioning
// context for JoinLayer, which is why the curves scroll with the cards instead
// of being re-measured on every frame.
// L'enveloppe qui rend la bande inerte s'intercale entre le panneau et son
// étape : elle doit donc reprendre le dimensionnement du panneau, sans quoi
// elle se réduit à son contenu et les cartes perdent leur largeur.
const stageBoxStyle = { display: 'flex', flex: 1, minWidth: 0 };

const ribbonStyle = {
  position: 'relative', display: 'flex',
  transition: 'transform var(--stage-ms) cubic-bezier(0.4, 0, 0.2, 1)',
};
// Default stretch: every column is as tall as the ribbon, and the ribbon is as
// tall as the tallest column — the clamped neighbours contributing only up to
// one screen, so the active column alone decides how far the page scrolls.
const panelStyle = {
  display: 'flex', flexShrink: 0, minWidth: 0,
  transition: 'opacity var(--stage-ms) ease-out',
};
// Icon-only, a nav button shrinks to about 35x27 — under the thumb it wants to
// be square and nearer 40. Only the padding changes; the rest is shared.
const navBtnCompact = {
  padding: 0, width: 40, height: 40, justifyContent: 'center', flexShrink: 0,
};
const navBtnStyled = {
  display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px',
  background: 'transparent', border: 'none', borderRadius: 7,
  color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 13, fontWeight: 500,
  transition: 'background 0.15s',
};
// The tour on arrival. Wording follows the user guide (server/utils/ai/help.md,
// journey / reports / ask).
const HOME_TOUR = [
  { target: 'home-stage-sources', title: 'Data Sources', text: 'Where your data comes from: connect a database, or import a file (CSV, Excel…). Click to go there.' },
  { target: 'home-stage-models', title: 'Data Models', text: 'Built on a source: the tables you use, how they join, and the fields — dimensions and measures — your reports offer.' },
  { target: 'home-stage-reports', title: 'Reports', text: 'Built on a data model: pages of visuals you share with your team. You are here.' },
  { target: 'home-workspace', title: 'Where you work', text: 'My Reports is your own space; workspaces are shared with your team. Switch here.' },
  { target: 'home-new-report', title: 'Create a report', text: 'From a file, a database, or a data model you already have.' },
  { target: 'home-import-file', title: 'The quickest start', text: 'Import a file — or drop it anywhere on this page — and the report opens on it.' },
  { target: 'home-help', title: 'Help', text: 'How anything works: ask in your own words, or read the user guide.' },
  { target: 'home-assistant', title: 'The assistant', text: 'Questions about your data, a report built for you, your own files: the chat slides in from here.' },
];
// A viewer reads reports: none of the building steps.
const VIEWER_TOUR = new Set(['home-workspace', 'home-help', 'home-assistant']);
function overviewBtnStyle(active) {
  return {
    ...navBtnStyled, padding: 6,
    background: active ? 'var(--accent-primary-soft)' : 'transparent',
    color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
  };
}

function askBtnStyle(active, compact) {
  return {
    ...navBtnStyled, ...(compact ? navBtnCompact : null),
    color: active ? 'var(--accent-primary)' : navBtnStyled.color,
    background: active ? 'var(--accent-primary-soft)' : 'transparent',
  };
}

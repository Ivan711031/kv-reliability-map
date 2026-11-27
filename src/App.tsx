import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Handle,
  Position,
  Panel,
  BaseEdge,
  useReactFlow,
  type Node,
  type Edge,
  type NodeProps,
  type EdgeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './App.css';
import { problems, methods, papers, gaps, verifyLabel, type Paper, type Gap } from './data';

type Kind = 'root' | 'problem' | 'method' | 'paper' | 'gap';
type NodeData = {
  kind: Kind;
  tone: string;
  title: string;
  sub?: string;
  lines?: [string, string][];
  badge?: string;
  stats?: { v: string; l: string }[];
  figure?: string;
  related?: boolean;
  collapsed?: boolean;
  childCount?: number;
  dim?: boolean;
};
type MapNode = Node<NodeData>;
type Box = { x: number; y: number; w: number; h: number }; // x, y 為中心點
type RadialEdgeData = { s: Box; t: Box; root: boolean };
type MapEdge = Edge<RadialEdgeData>;

// 論文卡片高度依內容而定：基本資訊 + 數據列 + 圖表縮圖
const STATS_H = 62;
const FIG_H = 150;
const sizeOf = (d: NodeData) => {
  const b = SIZE[d.kind];
  if (d.kind !== 'paper') return b;
  return { w: b.w, h: b.h + (d.stats?.length ? STATS_H : 0) + (d.figure ? FIG_H : 0) };
};

const SIZE: Record<Kind, { w: number; h: number }> = {
  root: { w: 250, h: 112 },
  problem: { w: 270, h: 132 },
  method: { w: 240, h: 100 },
  paper: { w: 330, h: 136 },
  gap: { w: 250, h: 68 },
};

function MapNodeView({ data }: NodeProps<MapNode>) {
  const cls = ['mnode', `k-${data.kind}`, `t-${data.tone}`, data.related ? 'related' : '', data.dim ? 'dim' : ''].join(' ');
  return (
    <div className={cls} style={{ width: sizeOf(data).w, height: sizeOf(data).h }}>
      {/* 連線由自訂 edge 依中心點計算，handle 只是 React Flow 需要的錨點 */}
      <Handle type="target" position={Position.Top} />
      <div className="mtitle">
        <span className="mtext">{data.title}</span>
        {data.badge && <span className={`badge b-${data.badge}`}>{verifyLabel[data.badge as keyof typeof verifyLabel] ?? data.badge}</span>}
      </div>
      {data.sub && <div className="msub">{data.sub}</div>}
      {data.lines && (
        <dl className="mlines">
          {data.lines.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {data.kind === 'paper' && !!data.stats?.length && (
        <div className="mstats">
          {data.stats.map((st) => (
            <div key={st.l} className="stat">
              <b>{st.v}</b>
              <span>{st.l}</span>
            </div>
          ))}
        </div>
      )}
      {data.figure && (
        <div className="mfig">
          <img src={data.figure} alt="" loading="lazy" draggable={false} />
        </div>
      )}
      {data.childCount !== undefined && data.childCount > 0 && (
        <div className="mtoggle">{data.collapsed ? `＋ 展開 ${data.childCount} 項` : '－ 收合'}</div>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

// 從矩形中心沿方向 (dx, dy) 射出，與矩形邊界的交點
function clip(b: Box, dx: number, dy: number) {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const t = Math.min(b.w / 2 / (Math.abs(ux) || 1e-9), b.h / 2 / (Math.abs(uy) || 1e-9));
  return { x: b.x + ux * (t + 4), y: b.y + uy * (t + 4) };
}

// 從中心向外彎曲的有機曲線：控制點沿著「離開圓心」的方向
function RadialEdge({ id, data }: EdgeProps<MapEdge>) {
  if (!data) return null;
  const { s, t, root } = data;
  const sp = clip(s, t.x - s.x, t.y - s.y);
  const tp = clip(t, s.x - t.x, s.y - t.y);
  const L = Math.hypot(tp.x - sp.x, tp.y - sp.y);
  const unit = (x: number, y: number) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };
  // 控制點方向 = 徑向（離開圓心）與「指向對方」的平均，避免 S 形繞線
  const d = unit(tp.x - sp.x, tp.y - sp.y);
  const rsRad = root ? d : unit(s.x, s.y);
  const rtRad = unit(t.x, t.y);
  const rs = unit(rsRad.x + d.x, rsRad.y + d.y);
  const rt = unit(rtRad.x + d.x, rtRad.y + d.y);
  const k = L * 0.38;
  const path = `M ${sp.x} ${sp.y} C ${sp.x + rs.x * k} ${sp.y + rs.y * k}, ${tp.x - rt.x * k} ${tp.y - rt.y * k}, ${tp.x} ${tp.y}`;
  return <BaseEdge id={id} path={path} />;
}

const nodeTypes = { map: MapNodeView };
const edgeTypes = { radial: RadialEdge };

// 可收合的群組：每個方法 + 每個問題的「研究缺口」群組
const ALL_GROUPS = [...methods.map((m) => m.id), ...problems.filter((p) => gaps.some((g) => g.problem === p.id)).map((p) => `gaps-${p.id}`)];

// 放射狀版面：依葉節點數分配扇形角度，各層放在不同半徑的橢圓上（橢圓較寬，因為卡片是橫的）
function layout(nodes: MapNode[], edges: MapEdge[], showFigs: boolean): { nodes: MapNode[]; edges: MapEdge[] } {
  const kids = new Map<string, string[]>();
  edges.forEach((e) => kids.set(e.source, [...(kids.get(e.source) ?? []), e.target]));
  const leafMemo = new Map<string, number>();
  const leaves = (id: string): number => {
    if (!leafMemo.has(id)) leafMemo.set(id, (kids.get(id) ?? []).reduce((a, c) => a + leaves(c), 0) || 1);
    return leafMemo.get(id)!;
  };
  const total = leaves('root');
  const deepest = Math.max(...nodes.map((n) => (n.data.kind === 'paper' || n.data.kind === 'gap' ? 3 : 0)));
  // 外圈依葉節點數放大，確保每個葉節點分到足夠弧長
  const outer = Math.max(820, (total * (showFigs ? 310 : 205)) / (2 * Math.PI) / 0.8);
  const RY = [0, 300, deepest ? Math.max(560, outer * 0.55) : 620, outer];
  const RX = RY.map((r, i) => r * (i === 3 ? 1.6 : 1.45));

  const pos = new Map<string, { x: number; y: number }>();
  const place = (id: string, a0: number, a1: number, depth: number) => {
    const a = (a0 + a1) / 2;
    pos.set(id, { x: RX[depth] * Math.cos(a), y: RY[depth] * Math.sin(a) });
    const cs = kids.get(id) ?? [];
    const weight = (c: string) => (depth === 0 ? Math.max(leaves(c), 2.5) : leaves(c));
    const sum = cs.reduce((acc, c) => acc + weight(c), 0);
    let cur = a0;
    for (const c of cs) {
      const span = ((a1 - a0) * weight(c)) / sum;
      place(c, cur, cur + span, depth + 1);
      cur += span;
    }
  };
  // 第一個問題（Data Integrity，通常最大）置中在右側
  const first = kids.get('root')?.[0];
  const firstW = first ? Math.max(leaves(first), 2.5) : 1;
  const allW = (kids.get('root') ?? []).reduce((a, c) => a + Math.max(leaves(c), 2.5), 0) || 1;
  const startA = -Math.PI * (firstW / allW);
  place('root', startA, startA + 2 * Math.PI, 0);

  const dataOf = new Map(nodes.map((n) => [n.id, n.data]));
  const box = (id: string): Box => ({ ...pos.get(id)!, ...sizeOf(dataOf.get(id)!) });
  return {
    nodes: nodes.map((n) => {
      const p = pos.get(n.id)!;
      const sz = sizeOf(n.data);
      return { ...n, position: { x: p.x - sz.w / 2, y: p.y - sz.h / 2 } };
    }),
    edges: edges.map((e) => ({
      ...e,
      data: { s: box(e.source), t: box(e.target), root: e.source === 'root' },
    })),
  };
}

type Selected = { type: 'paper'; item: Paper } | { type: 'gap'; item: Gap } | null;

function Flow() {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(ALL_GROUPS));
  const [focus, setFocus] = useState<string | null>(null);
  const [showRelated, setShowRelated] = useState(true);
  const [showGaps, setShowGaps] = useState(true);
  const [showFigs, setShowFigs] = useState(true);
  const [query, setQuery] = useState('');
  const [panelOpen, setPanelOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 600);
  const [selected, setSelected] = useState<Selected>(null);
  const { fitView } = useReactFlow();

  const { nodes, edges } = useMemo(() => {
    const ns: MapNode[] = [];
    const es: MapEdge[] = [];
    const q = query.trim().toLowerCase();
    const match = (p: Paper) =>
      !q || [p.title, p.short, p.venue, p.problem, p.approach, p.objective, p.sourceLabel].join(' ').toLowerCase().includes(q);
    const hits = new Set(q ? papers.filter(match).map((p) => p.method) : []);
    const isCollapsed = (id: string) => collapsed.has(id) && !hits.has(id);
    const edge = (s: string, t: string, tone: string, dashed = false) =>
      es.push({ id: `${s}->${t}`, source: s, target: t, type: 'radial', className: `e-${tone} d-${s === 'root' ? 1 : ns.find((n) => n.id === s)?.data.kind === 'problem' ? 2 : 3}${dashed ? ' dashed' : ''}` });

    ns.push({ id: 'root', type: 'map', position: { x: 0, y: 0 }, data: { kind: 'root', tone: 'root', title: 'KV Cache Reliability', sub: 'State of the Art · 2026-11' } });

    for (const pr of problems) {
      const ms = methods.filter((m) => m.problem === pr.id && (showRelated || !m.related));
      const gs = showGaps ? gaps.filter((g) => g.problem === pr.id) : [];
      const isCol = isCollapsed(pr.id) && !methods.some((m) => m.problem === pr.id && hits.has(m.id));
      ns.push({
        id: pr.id, type: 'map', position: { x: 0, y: 0 },
        data: { kind: 'problem', tone: pr.id, title: `${pr.title}　${pr.subtitle}`, sub: pr.question, lines: [['方法', pr.approaches]], collapsed: isCol, childCount: ms.length + gs.length },
      });
      edge('root', pr.id, pr.id);
      if (isCol) continue;

      for (const m of ms) {
        const ps = papers.filter((p) => p.method === m.id);
        const mCol = isCollapsed(m.id);
        ns.push({
          id: m.id, type: 'map', position: { x: 0, y: 0 },
          data: { kind: 'method', tone: pr.id, title: m.title, sub: m.note, related: m.related, collapsed: mCol, childCount: ps.length },
        });
        edge(pr.id, m.id, pr.id, m.related);
        if (mCol) continue;
        for (const p of ps) {
          ns.push({
            id: p.id, type: 'map', position: { x: 0, y: 0 },
            data: {
              kind: 'paper', tone: pr.id, title: `${p.short} — ${p.venue} ${p.year}`, badge: p.verify, stats: p.stats, figure: showFigs ? p.figure?.src : undefined, related: m.related, dim: !match(p),
              lines: [['Problem', p.problem], ['Method', p.approach], ['Objective', p.objective], ['Source', p.sourceLabel]],
            },
          });
          edge(m.id, p.id, pr.id, m.related);
        }
      }
      if (gs.length) {
        const gid = `gaps-${pr.id}`;
        ns.push({ id: gid, type: 'map', position: { x: 0, y: 0 }, data: { kind: 'method', tone: 'gap', title: '研究缺口 / 機會', sub: '目前文獻尚未充分涵蓋', collapsed: collapsed.has(gid), childCount: gs.length } });
        edge(pr.id, gid, 'gap', true);
        if (!collapsed.has(gid)) {
          for (const g of gs) {
            ns.push({ id: g.id, type: 'map', position: { x: 0, y: 0 }, data: { kind: 'gap', tone: 'gap', title: g.title, sub: g.status } });
            edge(gid, g.id, 'gap', true);
          }
        }
      }
    }
    return layout(ns, es, showFigs);
  }, [collapsed, showRelated, showGaps, showFigs, query]);

  useEffect(() => {
    const t = setTimeout(() => {
      // 展開某群組時只聚焦在它和它的子節點，避免整張圖縮到看不清
      const ids = focus ? [focus, ...edges.filter((e) => e.source === focus).map((e) => e.target)] : null;
      fitView({ duration: 400, padding: 0.12, maxZoom: 1.1, nodes: ids && ids.length > 1 ? ids.map((id) => ({ id })) : undefined });
    }, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed, showRelated, showGaps, showFigs, focus, fitView]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelected(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onNodeClick = useCallback((_: unknown, n: MapNode) => {
    if (n.data.kind === 'paper') {
      const p = papers.find((x) => x.id === n.id);
      if (p) setSelected({ type: 'paper', item: p });
    } else if (n.data.kind === 'gap') {
      const g = gaps.find((x) => x.id === n.id);
      if (g) setSelected({ type: 'gap', item: g });
    } else if (n.data.kind !== 'root') {
      setCollapsed((prev) => {
        const s = new Set(prev);
        if (s.has(n.id)) {
          s.delete(n.id);
          setFocus(n.id);
        } else {
          s.add(n.id);
          setFocus(null);
        }
        return s;
      });
    }
  }, []);

  return (
    <div className="app">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeClick={onNodeClick}
        onPaneClick={() => setSelected(null)}
        nodesDraggable={false}
        nodesConnectable={false}
        minZoom={0.1}
        fitView
        proOptions={{ hideAttribution: false }}
      >
        <Background variant={BackgroundVariant.Dots} gap={28} size={1.2} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeClassName={(n) => `mm-${(n.data as NodeData).tone}`} />
        <Panel position="top-left" className={`toolbar${panelOpen ? '' : ' closed'}`}>
          <div className="tb-head">
            <h1>KV Cache Reliability 研究地圖</h1>
            <button className="tb-toggle" onClick={() => setPanelOpen((v) => !v)} aria-label={panelOpen ? '收起工具列' : '展開工具列'}>{panelOpen ? '−' : '☰'}</button>
          </div>
          {panelOpen && (<>
          <p className="hint">問題 → 方法 → 論文 → 點擊論文看細節。點擊問題或方法可收合。</p>
          <input placeholder="搜尋論文、會議、方法…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="btns">
            <button onClick={() => { setCollapsed(new Set()); setFocus(null); }}>全部展開</button>
            <button onClick={() => { setCollapsed(new Set(ALL_GROUPS)); setFocus(null); }}>收合到方法層</button>
          </div>
          <div className="toggles">
            <label><input type="checkbox" checked={showRelated} onChange={(e) => setShowRelated(e.target.checked)} /> 顯示非 KV 專用的相關工作</label>
            <label><input type="checkbox" checked={showGaps} onChange={(e) => setShowGaps(e.target.checked)} /> 顯示研究缺口</label>
            <label><input type="checkbox" checked={showFigs} onChange={(e) => setShowFigs(e.target.checked)} /> 顯示論文圖表縮圖</label>
          </div>
          <div className="legend">
            <span className="badge b-read">讀過全文</span>
            <span className="badge b-abstract">摘要</span>
            <span className="lg-dash">虛線 = 相關工作 / 缺口</span>
          </div>
          </>)}
        </Panel>
      </ReactFlow>
      {selected && <Drawer sel={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function Drawer({ sel, onClose }: { sel: NonNullable<Selected>; onClose: () => void }) {
  if (sel.type === 'gap') {
    const g = sel.item;
    return (
      <aside className="drawer">
        <button className="close" onClick={onClose} aria-label="關閉">×</button>
        <div className="kicker">研究缺口</div>
        <h2>{g.title}</h2>
        <p className="status">{g.status}</p>
        <p>{g.note}</p>
        <p className="caveat">此為根據目前文獻的初步判斷，不代表已確認沒有重複研究。</p>
      </aside>
    );
  }
  const p = sel.item;
  const pr = problems.find((x) => x.id === methods.find((m) => m.id === p.method)?.problem);
  return (
    <aside className={`drawer t-${pr?.id}`}>
      <button className="close" onClick={onClose} aria-label="關閉">×</button>
      <div className="kicker">{pr?.title} · {methods.find((m) => m.id === p.method)?.title}</div>
      <h2>{p.title}</h2>
      <p className="meta">
        {p.venue} {p.year} · <span className={`badge b-${p.verify}`}>{verifyLabel[p.verify]}</span>
      </p>
      {p.stats && (
        <div className="mstats drawer-stats">
          {p.stats.map((st) => (
            <div key={st.l} className="stat"><b>{st.v}</b><span>{st.l}</span></div>
          ))}
        </div>
      )}
      {p.figure && (
        <figure className="dfig">
          <a href={p.figure.src} target="_blank" rel="noreferrer" title="開新分頁看原尺寸">
            <img src={p.figure.src} alt={p.figure.caption} />
          </a>
          <figcaption>{p.figure.caption}<span>圖片取自原論文（{p.sourceLabel}），僅供研究整理引用。</span></figcaption>
        </figure>
      )}
      <table className="four">
        <tbody>
          <tr><th>Problem</th><td>{p.problem}</td></tr>
          <tr><th>Method</th><td>{p.approach}</td></tr>
          <tr><th>Objective</th><td>{p.objective}</td></tr>
          <tr><th>Source</th><td><a href={p.url} target="_blank" rel="noreferrer">{p.sourceLabel} ↗</a></td></tr>
        </tbody>
      </table>
      {p.faultModel && (<><h3>Fault Model</h3><p>{p.faultModel}</p></>)}
      <h3>主要發現 / 實驗結果</h3>
      <ul>{p.findings.map((f) => <li key={f}>{f}</li>)}</ul>
      {p.takeaway && (<><h3>對研究的啟示</h3><p>{p.takeaway}</p></>)}
      {p.caveat && <p className="caveat">注意：{p.caveat}</p>}
    </aside>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <Flow />
    </ReactFlowProvider>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  Panel,
  useReactFlow,
  type Node,
  type Edge,
  type NodeProps,
} from '@xyflow/react';
import dagre from '@dagrejs/dagre';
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
  related?: boolean;
  collapsed?: boolean;
  childCount?: number;
  dim?: boolean;
};
type MapNode = Node<NodeData>;

const SIZE: Record<Kind, { w: number; h: number }> = {
  root: { w: 220, h: 70 },
  problem: { w: 280, h: 128 },
  method: { w: 240, h: 96 },
  paper: { w: 320, h: 128 },
  gap: { w: 260, h: 64 },
};

function MapNodeView({ data }: NodeProps<MapNode>) {
  const cls = [
    'mnode',
    `k-${data.kind}`,
    `t-${data.tone}`,
    data.related ? 'related' : '',
    data.dim ? 'dim' : '',
  ].join(' ');
  return (
    <div className={cls} style={{ width: SIZE[data.kind].w, height: SIZE[data.kind].h }}>
      {data.kind !== 'root' && <Handle type="target" position={Position.Left} />}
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
      {data.childCount !== undefined && data.childCount > 0 && (
        <div className="mtoggle">{data.collapsed ? `＋ 展開 ${data.childCount} 項` : '－ 收合'}</div>
      )}
      {data.kind !== 'paper' && data.kind !== 'gap' && <Handle type="source" position={Position.Right} />}
    </div>
  );
}

const nodeTypes = { map: MapNodeView };

// 可收合的群組：每個方法 + 每個問題的「研究缺口」群組
const ALL_GROUPS = [...methods.map((m) => m.id), ...problems.filter((p) => gaps.some((g) => g.problem === p.id)).map((p) => `gaps-${p.id}`)];

function layout(nodes: MapNode[], edges: Edge[]): MapNode[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 18, ranksep: 90 });
  g.setDefaultEdgeLabel(() => ({}));
  [...nodes].reverse().forEach((n) => g.setNode(n.id, { width: SIZE[n.data.kind].w, height: SIZE[n.data.kind].h }));
  [...edges].reverse().forEach((e) => g.setEdge(e.source, e.target)); // dagre 會反轉兄弟順序，反向加入讓 Data Integrity 排在最上面
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    return { ...n, position: { x: p.x - SIZE[n.data.kind].w / 2, y: p.y - SIZE[n.data.kind].h / 2 } };
  });
}

type Selected = { type: 'paper'; item: Paper } | { type: 'gap'; item: Gap } | null;

function Flow() {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(ALL_GROUPS));
  const [focus, setFocus] = useState<string | null>(null);
  const [showRelated, setShowRelated] = useState(true);
  const [showGaps, setShowGaps] = useState(true);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Selected>(null);
  const { fitView } = useReactFlow();

  const { nodes, edges } = useMemo(() => {
    const ns: MapNode[] = [];
    const es: Edge[] = [];
    const q = query.trim().toLowerCase();
    const match = (p: Paper) =>
      !q || [p.title, p.short, p.venue, p.problem, p.approach, p.objective, p.sourceLabel].join(' ').toLowerCase().includes(q);
    const hits = new Set(q ? papers.filter(match).map((p) => p.method) : []);
    const isCollapsed = (id: string) => collapsed.has(id) && !hits.has(id);
    const edge = (s: string, t: string, tone: string, dashed = false) =>
      es.push({ id: `${s}->${t}`, source: s, target: t, type: 'smoothstep', className: `e-${tone}${dashed ? ' dashed' : ''}` });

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
              kind: 'paper', tone: pr.id, title: `${p.short} — ${p.venue} ${p.year}`, badge: p.verify, related: m.related, dim: !match(p),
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
    return { nodes: layout(ns, es), edges: es };
  }, [collapsed, showRelated, showGaps, query]);

  useEffect(() => {
    const t = setTimeout(() => {
      // 展開某群組時只聚焦在它和它的子節點，避免整張圖縮到看不清
      const ids = focus ? [focus, ...edges.filter((e) => e.source === focus).map((e) => e.target)] : null;
      fitView({ duration: 400, padding: 0.12, maxZoom: 1.1, nodes: ids && ids.length > 1 ? ids.map((id) => ({ id })) : undefined });
    }, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed, showRelated, showGaps, focus, fitView]);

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
        onNodeClick={onNodeClick}
        onPaneClick={() => setSelected(null)}
        nodesDraggable={false}
        nodesConnectable={false}
        minZoom={0.1}
        fitView
        proOptions={{ hideAttribution: false }}
      >
        <Background gap={24} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeClassName={(n) => `mm-${(n.data as NodeData).tone}`} />
        <Panel position="top-left" className="toolbar">
          <h1>KV Cache Reliability 研究地圖</h1>
          <p className="hint">問題 → 方法 → 論文 → 點擊論文看細節。點擊問題或方法可收合。</p>
          <input placeholder="搜尋論文、會議、方法…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="btns">
            <button onClick={() => { setCollapsed(new Set()); setFocus(null); }}>全部展開</button>
            <button onClick={() => { setCollapsed(new Set(ALL_GROUPS)); setFocus(null); }}>收合到方法層</button>
          </div>
          <div className="toggles">
            <label><input type="checkbox" checked={showRelated} onChange={(e) => setShowRelated(e.target.checked)} /> 顯示非 KV 專用的相關工作</label>
            <label><input type="checkbox" checked={showGaps} onChange={(e) => setShowGaps(e.target.checked)} /> 顯示研究缺口</label>
          </div>
          <div className="legend">
            <span className="badge b-read">讀過全文</span>
            <span className="badge b-abstract">摘要</span>
            <span className="lg-dash">虛線 = 相關工作 / 缺口</span>
          </div>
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

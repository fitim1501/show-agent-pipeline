import { Background, Controls, Handle, MarkerType, Position, ReactFlow } from "@xyflow/react";
import type { Edge, Node, NodeProps } from "@xyflow/react";
import type { DeclaredLink, InstructionNode } from "../shared/map.ts";

type FlowNode = Node<Pick<InstructionNode, "name" | "kind" | "origin"> & { highlighted: boolean }, "source">;

function MapNode({ data, selected }: NodeProps<FlowNode>) {
  return (
    <div className={`map-node map-node--${data.kind}${selected ? " is-selected" : ""}${data.highlighted ? " is-highlighted" : ""}`}>
      <Handle type="target" position={Position.Left} />
      <span className="node-origin">{data.kind === "skill" ? "Skill" : "Instruction"} · {data.origin}</span>
      <strong title={data.name}>{data.name}</strong>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { source: MapNode };

interface GraphProps {
  nodes: InstructionNode[];
  links: DeclaredLink[];
  selected: string | null;
  highlighted: string[];
  selectNode: (id: string) => void;
  openLink: (link: DeclaredLink) => void;
}

export default function Graph({ nodes, links, selected, highlighted, selectNode, openLink }: GraphProps) {
  const instructions = nodes.filter((node) => node.kind === "instruction");
  const skills = nodes.filter((node) => node.kind === "skill");
  const rows = Math.min(8, Math.ceil(Math.sqrt(skills.length)));
  const flowNodes = [...instructions, ...skills].map<FlowNode>((node, index) => {
    const observed = highlighted.includes(node.id);
    const position = index < instructions.length
      ? { x: 0, y: index * 94 }
      : { x: (instructions.length ? 274 : 0) + Math.floor((index - instructions.length) / rows) * 274,
        y: ((index - instructions.length) % rows) * 94 };
    return {
      id: node.id,
      type: "source",
      data: { name: node.name, kind: node.kind, origin: node.origin, highlighted: observed },
      position,
      width: 212,
      height: 62,
      selected: selected === node.id,
      ariaLabel: `Inspect ${node.name} in the map${observed ? " (observed in session)" : ""}`,
    };
  });
  const flowEdges = links.map<Edge>((link) => {
    const active = selected === link.sourceId || selected === link.targetId;
    const color = active ? "#503bb7" : "#9291a4";
    return {
      id: link.id, source: link.sourceId, target: link.targetId,
      ariaLabel: "Open Declared Link evidence",
      label: link.order,
      type: "smoothstep",
      style: { stroke: color, strokeWidth: active ? 2.3 : 1.3, opacity: selected && !active ? 0.28 : 1 },
      markerEnd: { type: MarkerType.ArrowClosed, color },
    };
  });

  return (
    <ReactFlow
      nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes}
      onNodeClick={(_, node) => selectNode(node.id)}
      onEdgeClick={(_, edge) => {
        const link = links.find(({ id }) => id === edge.id);
        if (link) openLink(link);
      }}
      nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
      minZoom={0.04} maxZoom={2} fitView fitViewOptions={{ padding: 0.22, maxZoom: 1.12 }}
    >
      <Background color="#dedbea" gap={22} size={1.1} />
      <Controls showInteractive={false} position="bottom-right" />
    </ReactFlow>
  );
}

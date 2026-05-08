export type Vector = { x: number; y: number };

export enum NodeType {
  TARGET = 'target',
  DATABASE = 'database',
  FOLDER = 'folder',
  CHART = 'chart',
  ROCKET = 'rocket',
  SEARCH = 'search',
  GEAR = 'gear',
  ROBOT = 'robot'
}

export type NodeData = {
  id: string;
  type: NodeType;
  name: string;
  position: Vector;
  width?: number;
  height?: number;
  color?: string;
};

export enum ArrowType {
  NONE = 'none',
  FORWARD = 'forward',
  REVERSE = 'reverse',
  BIDIRECTIONAL = 'bidirectional'
}

export enum ArrowStyle {
  SOLID = 'solid',
  DASHED = 'dashed',
  DOTTED = 'dotted'
}

export enum AnimationSpeed {
  OFF = 'off',
  SLOW = 'slow',
  MEDIUM = 'medium',
  FAST = 'fast'
}

export type ArrowData = {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  fromSide: 'N' | 'S' | 'E' | 'W';
  toSide: 'N' | 'S' | 'E' | 'W';
  label?: string;
  type: ArrowType;
  style: ArrowStyle;
  curvature?: Vector;
  color: string;
  speed: AnimationSpeed;
  dotColor: string;
};

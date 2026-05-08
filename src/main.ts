import './index.css';
import { Vector, NodeType, NodeData, ArrowData, ArrowType, ArrowStyle, AnimationSpeed } from './types';
import { ICONS, COLOR_SWATCHES } from './icons';
import html2canvas from 'html2canvas';
import { GoogleGenAI, Type } from "@google/genai";
// @ts-ignore
import gifshot from 'gifshot';

class ElectronFlow {
  private nodes: NodeData[] = [];
  private arrows: ArrowData[] = [];
  private selectedElement: { id: string, type: 'node' | 'arrow' } | null = null;
  
  private zoom = 1;
  private pan: Vector = { x: 0, y: 0 };
  private isPanning = false;
  private isSpaceDown = false;
  private activeTool: 'select' | 'connect' | 'pan' = 'select';
  
  private dragNode: { id: string, startPos: Vector, mouseOffset: Vector } | null = null;
  private dragResize: { id: string, startWidth: number, startHeight: number, startMousePos: Vector } | null = null;
  private dragCurvature: { id: string, startCurvature: Vector, startMousePos: Vector } | null = null;
  private connectionDrag: { fromNodeId: string, fromSide: 'N'|'S'|'E'|'W', currentPos: Vector } | null = null;

  private viewport: HTMLElement;
  private canvasWrapper: HTMLElement;
  private nodesLayer: HTMLElement;
  private svgLayer: SVGSVGElement;
  private propertiesPanel: HTMLElement;

  constructor() {
    this.viewport = document.getElementById('viewport')!;
    this.canvasWrapper = document.getElementById('canvas-wrapper')!;
    this.nodesLayer = document.getElementById('nodes-layer')!;
    this.svgLayer = document.getElementById('svg-layer') as unknown as SVGSVGElement;
    this.propertiesPanel = document.getElementById('properties-panel')!;
    
    this.init();
  }

  private init() {
    // Start with empty canvas as requested
    this.nodes = [];
    this.arrows = [];
    this.selectedElement = null;

    this.setupEventListeners();
    this.setupAiCapture();
    this.renderLibrary();
    this.update();
  }

  private setupAiCapture() {
    const btn = document.getElementById('btn-ai-capture') as HTMLElement;
    const input = document.getElementById('ai-capture-input') as HTMLInputElement;
    const progressBar = document.getElementById('ai-progress-bar') as HTMLElement;

    btn.onclick = () => input.click();

    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = async (event) => {
        const base64 = (event.target?.result as string).split(',')[1];
        await this.analyzeDiagramWithAi(base64, progressBar, btn);
      };
      reader.readAsDataURL(file);
      input.value = ''; // Reset for same file re-upload
    };
  }

  private async analyzeDiagramWithAi(base64Data: string, progressBar: HTMLElement, btn: HTMLElement) {
    const originalText = btn.innerText;
    btn.classList.add('opacity-50', 'pointer-events-none');
    btn.innerText = 'Analyzing...';
    progressBar.style.transform = 'translateX(-50%)';

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
      
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [
          {
            parts: [
              {
                text: `Analyze this diagram image. Extract all nodes and their directional connections.
                Nodes have: name, type (select the most representative from: target, database, folder, chart, rocket, search, gear, robot), and relative position in canvas (x: 0-1000, y: 0-600).
                Arrows have: fromNodeIndex, toNodeIndex, label (optional), and the sides they connect from/to (N, S, E, or W).
                Return a structured JSON.`,
              },
              {
                inlineData: {
                  mimeType: "image/jpeg",
                  data: base64Data,
                },
              },
            ],
          },
        ],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              nodes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    type: { type: Type.STRING, enum: Object.values(NodeType) },
                    x: { type: Type.NUMBER },
                    y: { type: Type.NUMBER },
                  },
                  required: ["name", "type", "x", "y"],
                },
              },
              arrows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    fromNodeIndex: { type: Type.INTEGER },
                    toNodeIndex: { type: Type.INTEGER },
                    label: { type: Type.STRING },
                    fromSide: { type: Type.STRING, enum: ["N", "S", "E", "W"] },
                    toSide: { type: Type.STRING, enum: ["N", "S", "E", "W"] },
                  },
                  required: ["fromNodeIndex", "toNodeIndex", "fromSide", "toSide"],
                },
              },
            },
            required: ["nodes", "arrows"],
          },
        },
      });

      const data = JSON.parse(response.text);
      
      // Convert to app format
      const newNodes: NodeData[] = data.nodes.map((n: any) => ({
        id: Math.random().toString(36).substr(2, 9),
        name: n.name,
        type: n.type as NodeType,
        position: { x: n.x, y: n.y },
        color: COLOR_SWATCHES[Math.floor(Math.random() * COLOR_SWATCHES.length)]
      }));

      const newArrows: ArrowData[] = data.arrows.map((a: any) => {
        const from = newNodes[a.fromNodeIndex];
        const to = newNodes[a.toNodeIndex];
        if (!from || !to) return null;

        return {
          id: Math.random().toString(36).substr(2, 9),
          fromNodeId: from.id,
          toNodeId: to.id,
          fromSide: a.fromSide,
          toSide: a.toSide,
          label: a.label,
          type: ArrowType.FORWARD,
          style: ArrowStyle.SOLID,
          color: '#ffffff',
          speed: AnimationSpeed.MEDIUM,
          dotColor: COLOR_SWATCHES[Math.floor(Math.random() * COLOR_SWATCHES.length)]
        };
      }).filter(Boolean) as ArrowData[];

      // Clear current and add new
      this.nodes = newNodes;
      this.arrows = newArrows;
      this.selectedElement = null;
      
      // Center the view roughly
      if (newNodes.length > 0) {
        const avgX = newNodes.reduce((acc, n) => acc + n.position.x, 0) / newNodes.length;
        const avgY = newNodes.reduce((acc, n) => acc + n.position.y, 0) / newNodes.length;
        this.pan.x = (this.viewport.clientWidth / 2) - (avgX * this.zoom);
        this.pan.y = (this.viewport.clientHeight / 2) - (avgY * this.zoom);
      }

      this.update();
      progressBar.style.transform = 'translateX(0%)';
      setTimeout(() => {
        progressBar.style.transform = 'translateX(-100%)';
      }, 500);

    } catch (error) {
      console.error('AI Analysis failed:', error);
      alert('AI was unable to process this image. Please try a clearer screenshot.');
    } finally {
      btn.innerText = originalText;
      btn.classList.remove('opacity-50', 'pointer-events-none');
    }
  }

  private renderLibrary() {
    const lib = document.getElementById('node-library')!;
    Object.values(NodeType).forEach(type => {
      const tile = document.createElement('div');
      tile.className = 'p-3 bg-[#121222] border border-[#2d2d44] rounded-lg flex flex-col items-center gap-2 cursor-grab hover:border-blue-500 transition-all group';
      tile.draggable = true;
      tile.innerHTML = `
        <div class="text-slate-400 group-hover:text-blue-400 transition-colors">${ICONS[type]}</div>
        <span class="text-[10px] text-slate-500 font-medium capitalize">${type}</span>
      `;
      tile.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('nodeType', type);
      });
      lib.appendChild(tile);
    });
  }

  private setupEventListeners() {
    // Toolbar
    (document.getElementById('tool-select') as HTMLElement).onclick = () => this.setTool('select');
    (document.getElementById('tool-connect') as HTMLElement).onclick = () => this.setTool('connect');
    (document.getElementById('tool-pan') as HTMLElement).onclick = () => this.setTool('pan');
    
    (document.getElementById('zoom-in') as HTMLElement).onclick = () => this.changeZoom(0.1);
    (document.getElementById('zoom-out') as HTMLElement).onclick = () => this.changeZoom(-0.1);
    (document.getElementById('btn-clear') as HTMLElement).onclick = () => {
      if (confirm('Clear entire canvas?')) {
        this.nodes = [];
        this.arrows = [];
        this.selectedElement = null;
        this.update();
      }
    };

    (document.getElementById('btn-export') as HTMLElement).onclick = () => this.exportCanvas();
    (document.getElementById('btn-export-gif') as HTMLElement).onclick = () => this.exportGif();

    (document.getElementById('btn-add-node') as HTMLElement).onclick = () => {
      const name = (document.getElementById('new-node-name') as HTMLInputElement).value;
      const newNode: NodeData = {
        id: Math.random().toString(36).substr(2, 9),
        type: NodeType.TARGET,
        name: name || 'New Node',
        position: { x: (window.innerWidth/2 - this.pan.x) / this.zoom, y: (window.innerHeight/2 - this.pan.y) / this.zoom }
      };
      this.nodes.push(newNode);
      this.selectedElement = { id: newNode.id, type: 'node' };
      this.update();
    };

    // Canvas Events
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') {
        this.isSpaceDown = true;
        this.viewport.style.cursor = 'grab';
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this.selectedElement) {
          this.deleteSelected();
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.isSpaceDown = false;
        if (this.activeTool !== 'pan') this.viewport.style.cursor = 'crosshair';
      }
    });

    this.viewport.addEventListener('mousedown', (e) => {
      if (e.button === 1 || (e.button === 0 && (this.activeTool === 'pan' || this.isSpaceDown))) {
        this.isPanning = true;
        this.viewport.style.cursor = 'grabbing';
      } else if (e.button === 0) {
        // Deselect if clicking empty space
        if (e.target === this.viewport || e.target === document.getElementById('canvas-grid')) {
          this.selectedElement = null;
          this.update();
        }
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.isPanning) {
        this.pan.x += e.movementX;
        this.pan.y += e.movementY;
        this.updateTransform();
      }
      if (this.dragNode) {
        const clientRect = this.viewport.getBoundingClientRect();
        this.dragNode.startPos.x = (e.clientX - clientRect.left - this.pan.x) / this.zoom - this.dragNode.mouseOffset.x;
        this.dragNode.startPos.y = (e.clientY - clientRect.top - this.pan.y) / this.zoom - this.dragNode.mouseOffset.y;
        
        const node = this.nodes.find(n => n.id === this.dragNode?.id);
        if (node) {
          node.position = { ...this.dragNode.startPos };
        }
        this.update();
      }
      if (this.dragResize) {
        const node = this.nodes.find(n => n.id === this.dragResize?.id);
        if (node) {
          const dx = (e.clientX - this.dragResize.startMousePos.x) / this.zoom;
          const dy = (e.clientY - this.dragResize.startMousePos.y) / this.zoom;
          node.width = Math.max(60, this.dragResize.startWidth + dx);
          node.height = Math.max(40, this.dragResize.startHeight + dy);
          this.update();
        }
      }
      if (this.dragCurvature) {
        const arrow = this.arrows.find(a => a.id === this.dragCurvature?.id);
        if (arrow) {
          const dx = (e.clientX - this.dragCurvature.startMousePos.x) / this.zoom;
          const dy = (e.clientY - this.dragCurvature.startMousePos.y) / this.zoom;
          arrow.curvature = {
            x: this.dragCurvature.startCurvature.x + dx,
            y: this.dragCurvature.startCurvature.y + dy
          };
          this.update();
        }
      }
      if (this.connectionDrag) {
        const clientRect = this.viewport.getBoundingClientRect();
        this.connectionDrag.currentPos = {
          x: (e.clientX - clientRect.left - this.pan.x) / this.zoom,
          y: (e.clientY - clientRect.top - this.pan.y) / this.zoom
        };
        this.renderArrows();
      }
    });

    window.addEventListener('mouseup', () => {
      this.isPanning = false;
      this.dragNode = null;
      this.dragResize = null;
      this.dragCurvature = null;
      if (this.connectionDrag) {
        this.connectionDrag = null;
        this.renderArrows();
      }
      if (this.activeTool === 'pan' || this.isSpaceDown) {
        this.viewport.style.cursor = 'grab';
      } else {
        this.viewport.style.cursor = 'crosshair';
      }
    });

    this.viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.05 : 0.05;
      this.changeZoom(delta);
    }, { passive: false });

    // Drag and Drop Node from Library
    this.viewport.addEventListener('dragover', (e) => e.preventDefault());
    this.viewport.addEventListener('drop', (e) => {
      e.preventDefault();
      const type = e.dataTransfer?.getData('nodeType') as NodeType;
      if (type) {
        const rect = this.viewport.getBoundingClientRect();
        const newNode: NodeData = {
          id: Math.random().toString(36).substr(2, 9),
          type,
          name: 'New ' + type,
          position: {
            x: (e.clientX - rect.left - this.pan.x) / this.zoom,
            y: (e.clientY - rect.top - this.pan.y) / this.zoom
          }
        };
        this.nodes.push(newNode);
        this.selectedElement = { id: newNode.id, type: 'node' };
        this.update();
      }
    });
  }

  private setTool(tool: 'select' | 'connect' | 'pan') {
    this.activeTool = tool;
    document.querySelectorAll('.tool-btn').forEach(btn => btn.classList.remove('active'));
    document.getElementById(`tool-${tool}`)?.classList.add('active');
    this.viewport.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
    
    // Update viewport class for tool-specific styling
    this.viewport.classList.remove('tool-select', 'tool-connect', 'tool-pan');
    this.viewport.classList.add(`tool-${tool}`);
  }

  private changeZoom(delta: number) {
    const oldZoom = this.zoom;
    this.zoom = Math.max(0.1, Math.min(3, this.zoom + delta));
    
    // Zoom around center logic could be added here, but simple zoom works for now
    document.getElementById('zoom-level')!.innerText = `${Math.round(this.zoom * 100)}%`;
    this.updateTransform();
  }

  private updateTransform() {
    this.canvasWrapper.style.transform = `translate(${this.pan.x}px, ${this.pan.y}px) scale(${this.zoom})`;
    const gridSize = 24 * this.zoom;
    const grid = document.getElementById('canvas-grid')!;
    grid.style.backgroundSize = `${gridSize}px ${gridSize}px`;
    grid.style.backgroundPosition = `${this.pan.x}px ${this.pan.y}px`;
  }

  private update() {
    this.renderNodes();
    this.renderArrows();
    this.updateTransform();
    this.renderProperties();
  }

  private renderNodes() {
    this.nodesLayer.innerHTML = '';
    this.nodes.forEach(node => {
      const el = document.createElement('div');
      const w = node.width || 128;
      const h = node.height || 80;
      el.className = `node absolute bg-[#1a1a2e] rounded-xl flex flex-col items-center justify-center gap-1 cursor-pointer transition-none select-none z-10 ${this.selectedElement?.id === node.id ? 'selected' : ''}`;
      el.style.left = `0px`;
      el.style.top = `0px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.setProperty('--x', `${node.position.x}px`);
      el.style.setProperty('--y', `${node.position.y}px`);
      
      const color = node.color || '#3b82f6';
      
      el.innerHTML = `
        <div class="text-slate-400" style="color: ${color}">${ICONS[node.type]}</div>
        <div class="text-[11px] font-medium text-center w-full truncate px-2 editable-label">${node.name}</div>
        
        <!-- Connection Dots -->
        <div class="connection-dot absolute -top-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rounded-full cursor-crosshair hover:scale-125 transition-transform" data-side="N"></div>
        <div class="connection-dot absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rounded-full cursor-crosshair hover:scale-125 transition-transform" data-side="S"></div>
        <div class="connection-dot absolute top-1/2 -left-1.5 -translate-y-1/2 w-3 h-3 rounded-full cursor-crosshair hover:scale-125 transition-transform" data-side="W"></div>
        <div class="connection-dot absolute top-1/2 -right-1.5 -translate-y-1/2 w-3 h-3 rounded-full cursor-crosshair hover:scale-125 transition-transform" data-side="E"></div>

        <!-- Resize Handle -->
        <div class="resize-handle absolute bottom-1 right-1 w-3 h-3 cursor-nwse-resize opacity-0 hover:opacity-100 transition-opacity">
          <svg viewBox="0 0 10 10" class="w-full h-full text-slate-600"><path d="M0 10 L10 10 L10 0 Z" fill="currentColor"/></svg>
        </div>

        <!-- Ghost Zones (for quick add) -->
        <button class="ghost-zone absolute -top-10 left-1/2 -translate-x-1/2 w-6 h-6 rounded flex items-center justify-center text-xs" data-dir="N">↑</button>
        <button class="ghost-zone absolute -bottom-10 left-1/2 -translate-x-1/2 w-6 h-6 rounded flex items-center justify-center text-xs" data-dir="S">↓</button>
        <button class="ghost-zone absolute top-1/2 -left-10 -translate-y-1/2 w-6 h-6 rounded flex items-center justify-center text-xs" data-dir="W">←</button>
        <button class="ghost-zone absolute top-1/2 -right-10 -translate-y-1/2 w-6 h-6 rounded flex items-center justify-center text-xs" data-dir="E">→</button>
        
        <button class="ghost-zone absolute -top-9 -left-9 w-6 h-6 rounded flex items-center justify-center text-xs rotate-[-45deg]" data-dir="NW">↑</button>
        <button class="ghost-zone absolute -top-9 -right-9 w-6 h-6 rounded flex items-center justify-center text-xs rotate-[45deg]" data-dir="NE">↑</button>
        <button class="ghost-zone absolute -bottom-9 -left-9 w-6 h-6 rounded flex items-center justify-center text-xs rotate-[225deg]" data-dir="SW">↑</button>
        <button class="ghost-zone absolute -bottom-9 -right-9 w-6 h-6 rounded flex items-center justify-center text-xs rotate-[135deg]" data-dir="SE">↑</button>
      `;

      // Event Handlers
      el.addEventListener('mousedown', (e) => {
        if (this.activeTool === 'pan' || this.isSpaceDown) return;
        e.stopPropagation();
        this.selectedElement = { id: node.id, type: 'node' };
        
        const target = e.target as HTMLElement;
        if (target.closest('.resize-handle')) {
          this.dragResize = {
            id: node.id,
            startWidth: node.width || 128,
            startHeight: node.height || 80,
            startMousePos: { x: e.clientX, y: e.clientY }
          };
          return;
        }

        const rect = el.getBoundingClientRect();
        this.dragNode = {
          id: node.id,
          startPos: { ...node.position },
          mouseOffset: {
            x: (e.clientX - rect.left) / this.zoom,
            y: (e.clientY - rect.top) / this.zoom
          }
        };
        this.update();
      });

      el.addEventListener('dblclick', (e) => {
        const label = el.querySelector('.editable-label') as HTMLElement;
        const input = document.createElement('input');
        input.value = node.name;
        input.className = 'bg-[#1a1a2e] text-[11px] font-bold text-center w-full border border-blue-500 outline-none rounded';
        label.replaceWith(input);
        input.focus();
        input.select();
        
        const finish = () => {
          node.name = input.value || node.name;
          this.update();
        };
        input.onblur = finish;
        input.onkeydown = (e) => { if (e.key === 'Enter') finish(); };
      });

      // Quick Add
      el.querySelectorAll('.ghost-zone').forEach(gz => {
        gz.addEventListener('mousedown', (e) => {
          e.stopPropagation();
          const dir = gz.getAttribute('data-dir') as 'N'|'S'|'E'|'W';
          this.quickAdd(node, dir);
        });
      });

      // Manual Connect
      el.querySelectorAll('.connection-dot').forEach(dot => {
        dot.addEventListener('mousedown', (e) => {
          e.stopPropagation();
          const side = dot.getAttribute('data-side') as 'N'|'S'|'E'|'W';
          this.connectionDrag = {
            fromNodeId: node.id,
            fromSide: side,
            currentPos: { ...node.position }
          };
          this.renderArrows();
        });

        dot.addEventListener('mouseup', (e) => {
          if (this.connectionDrag && this.connectionDrag.fromNodeId !== node.id) {
            e.stopPropagation();
            const side = dot.getAttribute('data-side') as 'N'|'S'|'E'|'W';
            const arrowId = Math.random().toString(36).substr(2, 9);
            this.arrows.push({
              id: arrowId,
              fromNodeId: this.connectionDrag.fromNodeId,
              toNodeId: node.id,
              fromSide: this.connectionDrag.fromSide,
              toSide: side,
              type: ArrowType.FORWARD,
              style: ArrowStyle.SOLID,
              color: '#ffffff',
              speed: AnimationSpeed.MEDIUM,
              dotColor: '#00ffff'
            });
            this.connectionDrag = null;
            this.selectedElement = { id: arrowId, type: 'arrow' };
            this.update();
          }
        });
      });

      // Right Click Context Menu
      el.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.selectedElement = { id: node.id, type: 'node' };
        this.update();
        
        this.showContextMenu(e.clientX, e.clientY, node);
      };

      this.nodesLayer.appendChild(el);
    });
  }

  private showContextMenu(x: number, y: number, node: NodeData) {
    const existing = document.getElementById('context-menu');
    if (existing) existing.remove();

    const menu = document.createElement('div');
    menu.id = 'context-menu';
    menu.className = 'fixed bg-[#1a1a2e] border border-[#2d2d44] rounded shadow-2xl py-1 z-[100] w-40 text-xs';
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    
    const items = [
      { label: 'Duplicate', icon: '📋', action: () => this.duplicateNode(node) },
      { label: 'Delete', icon: '🗑️', action: () => this.deleteSelected() },
      { divider: true },
      { label: 'Red Tint', icon: '🔴', action: () => { node.color = '#ef4444'; this.update(); } },
      { label: 'Blue Tint', icon: '🔵', action: () => { node.color = '#3b82f6'; this.update(); } },
    ];

    items.forEach(item => {
      if ('divider' in item) {
        const d = document.createElement('div');
        d.className = 'border-t border-[#2d2d44] my-1';
        menu.appendChild(d);
        return;
      }
      const btn = document.createElement('button');
      btn.className = 'w-full px-3 py-2 flex items-center gap-3 hover:bg-white/5 transition-colors text-left text-slate-300 hover:text-white';
      btn.innerHTML = `<span>${item.icon}</span> <span>${item.label}</span>`;
      btn.onclick = () => {
        item.action();
        menu.remove();
      };
      menu.appendChild(btn);
    });

    document.body.appendChild(menu);
    
    const hideMenu = () => {
      menu.remove();
      window.removeEventListener('mousedown', hideMenu);
    };
    setTimeout(() => window.addEventListener('mousedown', hideMenu), 10);
  }

  private duplicateNode(node: NodeData) {
    const newNode: NodeData = {
      ...node,
      id: Math.random().toString(36).substr(2, 9),
      position: { x: node.position.x + 40, y: node.position.y + 40 },
      name: `${node.name} (Copy)`
    };
    this.nodes.push(newNode);
    this.selectedElement = { id: newNode.id, type: 'node' };
    this.update();
  }

  private quickAdd(parent: NodeData, dir: string) {
    const spacing = 220;
    const diagSpacing = 160;
    let pos = { ...parent.position };
    let parentSide: 'N'|'S'|'E'|'W' = 'S';
    let toSide: 'N'|'S'|'E'|'W' = 'N';
    
    if (dir === 'N') { pos.y -= spacing; parentSide = 'N'; toSide = 'S'; }
    else if (dir === 'S') { pos.y += spacing; parentSide = 'S'; toSide = 'N'; }
    else if (dir === 'W') { pos.x -= spacing; parentSide = 'W'; toSide = 'E'; }
    else if (dir === 'E') { pos.x += spacing; parentSide = 'E'; toSide = 'W'; }
    else if (dir === 'NW') { pos.x -= diagSpacing; pos.y -= diagSpacing; parentSide = 'W'; toSide = 'E'; }
    else if (dir === 'NE') { pos.x += diagSpacing; pos.y -= diagSpacing; parentSide = 'E'; toSide = 'W'; }
    else if (dir === 'SW') { pos.x -= diagSpacing; pos.y += diagSpacing; parentSide = 'W'; toSide = 'E'; }
    else if (dir === 'SE') { pos.x += diagSpacing; pos.y += diagSpacing; parentSide = 'E'; toSide = 'W'; }

    const newNode: NodeData = {
      id: Math.random().toString(36).substr(2, 9),
      type: NodeType.GEAR,
      name: 'Sub Process',
      position: pos
    };
    this.nodes.push(newNode);
    this.arrows.push({
      id: Math.random().toString(36).substr(2, 9),
      fromNodeId: parent.id,
      toNodeId: newNode.id,
      fromSide: parentSide,
      toSide: toSide,
      type: ArrowType.FORWARD,
      style: ArrowStyle.SOLID,
      color: '#ffffff',
      speed: AnimationSpeed.MEDIUM,
      dotColor: '#00ffff'
    });
    this.selectedElement = { id: newNode.id, type: 'node' };
    this.update();
  }

  private renderArrows() {
    this.svgLayer.innerHTML = '<defs><marker id="arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto"><polygon points="0 0, 10 3.5, 0 7" fill="currentColor" /></marker></defs>';
    
    this.arrows.forEach(arrow => {
      const fromNode = this.nodes.find(n => n.id === arrow.fromNodeId);
      const toNode = this.nodes.find(n => n.id === arrow.toNodeId);
      if (!fromNode || !toNode) return;

      const { d, mid } = this.calculateBezierPath(fromNode, toNode, arrow);
      this.drawArrowPath(d, arrow, mid);
    });

    if (this.connectionDrag) {
      const fromNode = this.nodes.find(n => n.id === this.connectionDrag?.fromNodeId);
      if (fromNode) {
        const fromPos = this.getSidePos(fromNode, this.connectionDrag.fromSide);
        const path = `M ${fromPos.x} ${fromPos.y} L ${this.connectionDrag.currentPos.x} ${this.connectionDrag.currentPos.y}`;
        const arrowEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        arrowEl.setAttribute('d', path);
        arrowEl.setAttribute('stroke', '#3b82f6');
        arrowEl.setAttribute('stroke-width', '2');
        arrowEl.setAttribute('fill', 'none');
        arrowEl.setAttribute('stroke-dasharray', '5,5');
        this.svgLayer.appendChild(arrowEl);
      }
    }
  }

  private calculateBezierPath(from: NodeData, to: NodeData, arrow: ArrowData): { d: string, mid: Vector } {
    const start = this.getSidePos(from, arrow.fromSide);
    const end = this.getSidePos(to, arrow.toSide);
    
    const dx = Math.abs(end.x - start.x) / 2;
    const dy = Math.abs(end.y - start.y) / 2;
    const defaultOffset = Math.max(50, Math.min(150, Math.max(dx, dy)));

    let c1 = { ...start };
    let c2 = { ...end };

    if (arrow.fromSide === 'N') c1.y -= defaultOffset;
    if (arrow.fromSide === 'S') c1.y += defaultOffset;
    if (arrow.fromSide === 'E') c1.x += defaultOffset;
    if (arrow.fromSide === 'W') c1.x -= defaultOffset;

    if (arrow.toSide === 'N') c2.y -= defaultOffset;
    if (arrow.toSide === 'S') c2.y += defaultOffset;
    if (arrow.toSide === 'E') c2.x += defaultOffset;
    if (arrow.toSide === 'W') c2.x -= defaultOffset;

    // Apply curvature offset
    if (arrow.curvature) {
      c1.x += arrow.curvature.x;
      c1.y += arrow.curvature.y;
      c2.x += arrow.curvature.x;
      c2.y += arrow.curvature.y;
    }

    // Midpoint for the handle (roughly at the center of the bezier)
    // Cubic bezier midpoint formula: B(0.5) = (1-0.5)^3*P0 + 3(1-0.5)^2*0.5*P1 + 3(1-0.5)*0.5^2*P2 + 0.5^3*P3
    const t = 0.5;
    const mid = {
      x: Math.pow(1-t, 3)*start.x + 3*Math.pow(1-t, 2)*t*c1.x + 3*(1-t)*Math.pow(t, 2)*c2.x + Math.pow(t, 3)*end.x,
      y: Math.pow(1-t, 3)*start.y + 3*Math.pow(1-t, 2)*t*c1.y + 3*(1-t)*Math.pow(t, 2)*c2.y + Math.pow(t, 3)*end.y
    };

    return {
      d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
      mid
    };
  }

  private getSidePos(node: NodeData, side: string): Vector {
    const w = node.width || 128;
    const h = node.height || 80;
    if (side === 'N') return { x: node.position.x + w/2, y: node.position.y };
    if (side === 'S') return { x: node.position.x + w/2, y: node.position.y + h };
    if (side === 'E') return { x: node.position.x + w, y: node.position.y + h/2 };
    if (side === 'W') return { x: node.position.x, y: node.position.y + h/2 };
    return { x: node.position.x, y: node.position.y };
  }

  private drawArrowPath(d: string, arrow: ArrowData, mid: Vector) {
    const isSelected = this.selectedElement?.id === arrow.id;
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.style.cursor = 'pointer';
    g.setAttribute('pointer-events', 'auto');
    
    // Invisible fat path for easier clicking
    const clickPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    clickPath.setAttribute('d', d);
    clickPath.setAttribute('stroke', 'transparent');
    clickPath.setAttribute('stroke-width', '20');
    clickPath.setAttribute('fill', 'none');
    clickPath.onmousedown = (e) => {
      e.stopPropagation();
      this.selectedElement = { id: arrow.id, type: 'arrow' };
      this.update();
    };

    const mainPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    mainPath.setAttribute('d', d);
    mainPath.setAttribute('stroke', arrow.color);
    mainPath.setAttribute('stroke-width', isSelected ? '4' : '2');
    mainPath.setAttribute('fill', 'none');
    mainPath.setAttribute('id', `path-${arrow.id}`);
    
    if (arrow.style === ArrowStyle.DASHED) mainPath.setAttribute('stroke-dasharray', '8,8');
    if (arrow.style === ArrowStyle.DOTTED) mainPath.setAttribute('stroke-dasharray', '2,6');

    if (arrow.type === ArrowType.FORWARD || arrow.type === ArrowType.BIDIRECTIONAL) {
      mainPath.setAttribute('marker-end', 'url(#arrowhead)');
    }
    if (arrow.type === ArrowType.REVERSE || arrow.type === ArrowType.BIDIRECTIONAL) {
      mainPath.setAttribute('marker-start', 'url(#arrowhead)');
    }

    g.appendChild(clickPath);
    g.appendChild(mainPath);

    // Curvature Handle (only if selected)
    if (isSelected) {
      const handle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      handle.setAttribute('cx', mid.x.toString());
      handle.setAttribute('cy', mid.y.toString());
      handle.setAttribute('r', '6');
      handle.setAttribute('fill', '#3b82f6');
      handle.setAttribute('stroke', '#ffffff');
      handle.setAttribute('stroke-width', '2');
      handle.style.cursor = 'move';
      
      handle.onmousedown = (e) => {
        e.stopPropagation();
        this.dragCurvature = {
          id: arrow.id,
          startCurvature: arrow.curvature || { x: 0, y: 0 },
          startMousePos: { x: e.clientX, y: e.clientY }
        };
      };
      g.appendChild(handle);
    }

    // Animation Dot
    if (arrow.speed !== AnimationSpeed.OFF) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('r', isSelected ? '5' : '4');
      dot.setAttribute('fill', arrow.dotColor);
      dot.style.filter = `drop-shadow(0 0 5px ${arrow.dotColor})`;
      
      const anim = document.createElementNS('http://www.w3.org/2000/svg', 'animateMotion');
      anim.setAttribute('dur', arrow.speed === AnimationSpeed.FAST ? '1.5s' : arrow.speed === AnimationSpeed.MEDIUM ? '3s' : '6s');
      anim.setAttribute('repeatCount', 'indefinite');
      anim.setAttribute('keyPoints', '0;1');
      anim.setAttribute('keyTimes', '0;1');
      anim.setAttribute('calcMode', 'linear');
      anim.innerHTML = `<mpath href="#path-${arrow.id}" />`;
      
      dot.appendChild(anim);
      g.appendChild(dot);
    }

    // Label
    if (arrow.label) {
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      const textPath = document.createElementNS('http://www.w3.org/2000/svg', 'textPath');
      textPath.setAttribute('href', `#path-${arrow.id}`);
      textPath.setAttribute('startOffset', '50%');
      textPath.setAttribute('text-anchor', 'middle');
      textPath.textContent = arrow.label;
      textPath.style.fontSize = '10px';
      textPath.style.fill = arrow.color;
      textPath.style.userSelect = 'none';
      textPath.setAttribute('dy', '-5');
      text.appendChild(textPath);
      g.appendChild(text);
    }

    this.svgLayer.appendChild(g);
  }

  private renderProperties() {
    if (!this.selectedElement) {
      this.propertiesPanel.innerHTML = `<div class="p-4 text-center mt-10"><div class="text-slate-500 text-xs italic">Select an element to see properties</div></div>`;
      return;
    }

    if (this.selectedElement.type === 'node') {
      const node = this.nodes.find(n => n.id === this.selectedElement?.id);
      if (!node) return;
      
      this.propertiesPanel.innerHTML = `
        <div class="p-4 space-y-6">
          <label class="panel-header-label block">Node Properties</label>
          
          <div class="space-y-4">
            <div>
              <label class="text-[10px] text-slate-500 font-bold uppercase mb-1.5 block font-mono tracking-wider">Display Name</label>
              <input id="prop-name" type="text" value="${node.name}" class="w-full bg-[#0c0c14] border border-[#2d2d44] rounded px-3 py-2 text-xs outline-none focus:border-blue-500 text-slate-200">
            </div>

            <div>
              <label class="text-[10px] text-slate-500 font-bold uppercase mb-1.5 block font-mono tracking-wider">Icon Type</label>
              <div class="grid grid-cols-4 gap-2">
                ${Object.values(NodeType).map(t => `
                  <button class="icon-picker-btn p-2 rounded bg-[#121222] border ${node.type === t ? 'border-blue-500 bg-blue-500/10' : 'border-[#2d2d44] hover:border-[#3d3d5a]'} transition-colors" data-type="${t}">
                    ${ICONS[t]}
                  </button>
                `).join('')}
              </div>
            </div>

            <div>
              <label class="text-[10px] text-slate-500 font-bold uppercase mb-1.5 block font-mono tracking-wider">Theme Color</label>
              <div class="flex gap-2">
                ${COLOR_SWATCHES.map(c => `
                  <button class="w-6 h-6 rounded-full border-2 ${node.color === c ? 'border-white' : 'border-transparent'}" style="background-color: ${c}" data-color="${c}"></button>
                `).join('')}
              </div>
            </div>

            <div class="pt-4 border-t border-[#2d2d44]">
              <button id="btn-delete" class="w-full py-2 text-red-400 hover:bg-red-900/10 border border-red-900/30 text-[11px] font-medium rounded transition-all transition-colors uppercase tracking-tight">DELETE NODE</button>
            </div>
          </div>
        </div>
      `;

      (document.getElementById('prop-name') as HTMLElement).oninput = (e) => {
        node.name = (e.target as HTMLInputElement).value;
        this.renderNodes();
      };

      this.propertiesPanel.querySelectorAll('.icon-picker-btn').forEach(el => {
        const btn = el as HTMLElement;
        btn.onclick = () => {
          node.type = btn.getAttribute('data-type') as NodeType;
          this.update();
        };
      });

      this.propertiesPanel.querySelectorAll('[data-color]').forEach(el => {
        const btn = el as HTMLElement;
        btn.onclick = () => {
          node.color = btn.getAttribute('data-color')!;
          this.update();
        };
      });

      (document.getElementById('btn-delete') as HTMLElement).onclick = () => this.deleteSelected();

    } else {
      const arrow = this.arrows.find(a => a.id === this.selectedElement?.id);
      if (!arrow) return;

      this.propertiesPanel.innerHTML = `
        <div class="p-4 space-y-6">
          <label class="panel-header-label block">Arrow Properties</label>
          
          <div class="space-y-4">
            <div>
              <label class="text-[10px] text-slate-500 font-bold uppercase mb-1.5 block font-mono tracking-wider">Floating Label</label>
              <input id="prop-label" type="text" value="${arrow.label || ''}" class="w-full bg-[#0c0c14] border border-[#2d2d44] rounded px-3 py-2 text-xs outline-none focus:border-blue-500 text-slate-200">
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="text-[10px] text-slate-500 font-bold uppercase mb-1.5 block font-mono tracking-wider">Direction</label>
                <select id="prop-type" class="w-full bg-[#0c0c14] border border-[#2d2d44] rounded px-2 py-2 text-xs outline-none text-slate-300">
                  <option value="${ArrowType.NONE}" ${arrow.type === ArrowType.NONE ? 'selected' : ''}>None</option>
                  <option value="${ArrowType.FORWARD}" ${arrow.type === ArrowType.FORWARD ? 'selected' : ''}>Forward</option>
                  <option value="${ArrowType.REVERSE}" ${arrow.type === ArrowType.REVERSE ? 'selected' : ''}>Reverse</option>
                  <option value="${ArrowType.BIDIRECTIONAL}" ${arrow.type === ArrowType.BIDIRECTIONAL ? 'selected' : ''}>Double</option>
                </select>
              </div>

              <div>
                <label class="text-[10px] text-slate-500 font-bold uppercase mb-1.5 block font-mono tracking-wider">Line style</label>
                <select id="prop-style" class="w-full bg-[#0c0c14] border border-[#2d2d44] rounded px-2 py-2 text-xs outline-none text-slate-300">
                  <option value="${ArrowStyle.SOLID}" ${arrow.style === ArrowStyle.SOLID ? 'selected' : ''}>Solid</option>
                  <option value="${ArrowStyle.DASHED}" ${arrow.style === ArrowStyle.DASHED ? 'selected' : ''}>Dashed</option>
                  <option value="${ArrowStyle.DOTTED}" ${arrow.style === ArrowStyle.DOTTED ? 'selected' : ''}>Dotted</option>
                </select>
              </div>
            </div>

            <section class="p-3 bg-[#121222] border border-[#2d2d44] rounded-lg space-y-4">
              <div>
                <label class="text-[10px] text-slate-500 font-bold uppercase mb-2 block font-mono tracking-wider">Electron Flow</label>
                <select id="prop-speed" class="w-full bg-[#0c0c14] border border-[#2d2d44] rounded px-2 py-2 text-xs outline-none text-slate-300">
                  <option value="${AnimationSpeed.OFF}" ${arrow.speed === AnimationSpeed.OFF ? 'selected' : ''}>DISABLED</option>
                  <option value="${AnimationSpeed.SLOW}" ${arrow.speed === AnimationSpeed.SLOW ? 'selected' : ''}>SLOW</option>
                  <option value="${AnimationSpeed.MEDIUM}" ${arrow.speed === AnimationSpeed.MEDIUM ? 'selected' : ''}>NORMAL</option>
                  <option value="${AnimationSpeed.FAST}" ${arrow.speed === AnimationSpeed.FAST ? 'selected' : ''}>FAST</option>
                </select>
              </div>

              <div class="flex items-center justify-between">
                <span class="text-[10px] uppercase font-bold text-slate-500 tracking-tight">Signal Color</span>
                <div class="flex gap-2">
                  ${COLOR_SWATCHES.map(c => `
                    <button class="w-5 h-5 rounded-full border ${arrow.dotColor === c ? 'border-white ring-1 ring-white/30 ring-offset-1 ring-offset-[#121222]' : 'border-transparent'}" style="background-color: ${c}" data-target="dotColor" data-val="${c}"></button>
                  `).join('')}
                </div>
              </div>
            </section>

            <div class="pt-4 border-t border-[#2d2d44]">
              <button id="btn-delete" class="w-full py-2 text-red-400 hover:bg-red-900/10 border border-red-900/30 text-[11px] font-medium rounded transition-all transition-colors uppercase tracking-tight">DELETE ARROW</button>
            </div>
          </div>
        </div>
      `;

      (document.getElementById('prop-label') as HTMLElement).oninput = (e) => {
        arrow.label = (e.target as HTMLInputElement).value;
        this.renderArrows();
      };

      (document.getElementById('prop-type') as HTMLElement).onchange = (e) => {
        arrow.type = (e.target as HTMLSelectElement).value as ArrowType;
        this.renderArrows();
      };

      (document.getElementById('prop-style') as HTMLElement).onchange = (e) => {
        arrow.style = (e.target as HTMLSelectElement).value as ArrowStyle;
        this.renderArrows();
      };

      (document.getElementById('prop-speed') as HTMLElement).onchange = (e) => {
        arrow.speed = (e.target as HTMLSelectElement).value as AnimationSpeed;
        this.renderArrows();
      };

      this.propertiesPanel.querySelectorAll('[data-val]').forEach(el => {
        const btn = el as HTMLElement;
        btn.onclick = () => {
          const target = btn.getAttribute('data-target') as 'color' | 'dotColor';
          arrow[target] = btn.getAttribute('data-val')!;
          this.update();
        };
      });

      (document.getElementById('btn-delete') as HTMLElement).onclick = () => this.deleteSelected();
    }
  }

  private deleteSelected() {
    if (!this.selectedElement) return;
    if (this.selectedElement.type === 'node') {
      this.nodes = this.nodes.filter(n => n.id !== this.selectedElement?.id);
      this.arrows = this.arrows.filter(a => a.fromNodeId !== this.selectedElement?.id && a.toNodeId !== this.selectedElement?.id);
    } else {
      this.arrows = this.arrows.filter(a => a.id !== this.selectedElement?.id);
    }
    this.selectedElement = null;
    this.update();
  }

  private getDiagramBounds() {
    if (this.nodes.length === 0) return null;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    // Node bounds (with name label expansion consideration)
    this.nodes.forEach(node => {
      const w = node.width || 128;
      const h = node.height || 80;
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + w);
      maxY = Math.max(maxY, node.position.y + h);
    });

    // Arrow bounds (checking control points of beziers)
    this.arrows.forEach(arrow => {
      const fromNode = this.nodes.find(n => n.id === arrow.fromNodeId);
      const toNode = this.nodes.find(n => n.id === arrow.toNodeId);
      if (!fromNode || !toNode) return;

      const start = this.getSidePos(fromNode, arrow.fromSide);
      const end = this.getSidePos(toNode, arrow.toSide);
      
      const dx = Math.abs(end.x - start.x) / 2;
      const dy = Math.abs(end.y - start.y) / 2;
      const defaultOffset = Math.max(50, Math.min(150, Math.max(dx, dy)));

      const c1 = { ...start };
      const c2 = { ...end };

      if (arrow.fromSide === 'N') c1.y -= defaultOffset;
      if (arrow.fromSide === 'S') c1.y += defaultOffset;
      if (arrow.fromSide === 'E') c1.x += defaultOffset;
      if (arrow.fromSide === 'W') c1.x -= defaultOffset;

      if (arrow.toSide === 'N') c2.y -= defaultOffset;
      if (arrow.toSide === 'S') c2.y += defaultOffset;
      if (arrow.toSide === 'E') c2.x += defaultOffset;
      if (arrow.toSide === 'W') c2.x -= defaultOffset;

      // Apply curvature offset
      if (arrow.curvature) {
        c1.x += arrow.curvature.x;
        c1.y += arrow.curvature.y;
        c2.x += arrow.curvature.x;
        c2.y += arrow.curvature.y;
      }

      [start, end, c1, c2].forEach(p => {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      });
      
      // Consider label distance if exists (approximate)
      if (arrow.label) {
        minY -= 15; maxY += 15;
      }
    });

    const padding = 60;
    return {
      x: minX - padding,
      y: minY - padding,
      width: (maxX - minX) + padding * 2,
      height: (maxY - minY) + padding * 2,
      minX: minX - padding,
      minY: minY - padding
    };
  }

  private async exportCanvas() {
    const btn = document.getElementById('btn-export')!;
    const originalText = btn.innerText;
    btn.innerText = 'WAIT...';
    btn.classList.add('opacity-50');
    
    try {
      this.selectedElement = null; // Deselect to hide markers
      this.update();

      const bounds = this.getDiagramBounds();
      if (!bounds) return;
      
      const tempWrapper = this.canvasWrapper.cloneNode(true) as HTMLElement;
      tempWrapper.style.transform = 'none';
      tempWrapper.style.position = 'absolute';
      tempWrapper.style.left = `-${bounds.minX}px`;
      tempWrapper.style.top = `-${bounds.minY}px`;
      tempWrapper.style.backgroundColor = '#0c0c14';
      
      const container = document.createElement('div');
      container.style.position = 'absolute';
      container.style.left = '-9999px';
      container.style.width = `${bounds.width}px`;
      container.style.height = `${bounds.height}px`;
      container.style.overflow = 'hidden';
      container.appendChild(tempWrapper);
      document.body.appendChild(container);

      const canvas = await html2canvas(container, {
        backgroundColor: '#0c0c14',
        logging: false,
        useCORS: true,
        scale: 2
      });

      const link = document.createElement('a');
      link.download = 'flow-studio-diagram.png';
      link.href = canvas.toDataURL('image/png');
      link.click();
      
      document.body.removeChild(container);
    } catch (err) {
      console.error(err);
    } finally {
      btn.innerText = originalText;
      btn.classList.remove('opacity-50');
    }
  }

  private async exportGif() {
    const btn = document.getElementById('btn-export-gif')!;
    const originalText = btn.innerText;
    btn.innerText = 'REC...';
    btn.classList.add('opacity-50');
    
    try {
      this.selectedElement = null;
      this.update();

      const bounds = this.getDiagramBounds();
      if (!bounds) return;

      const container = document.createElement('div');
      container.style.position = 'absolute';
      container.style.left = '-9999px';
      container.style.width = `${bounds.width}px`;
      container.style.height = `${bounds.height}px`;
      container.style.overflow = 'hidden';
      container.style.backgroundColor = '#0c0c14';
      document.body.appendChild(container);

      const frames: string[] = [];
      const frameCount = 20;
      const fps = 12;

      for (let i = 0; i < frameCount; i++) {
        container.innerHTML = '';
        const tempWrapper = this.canvasWrapper.cloneNode(true) as HTMLElement;
        tempWrapper.style.transform = 'none';
        tempWrapper.style.position = 'absolute';
        tempWrapper.style.left = `-${bounds.minX}px`;
        tempWrapper.style.top = `-${bounds.minY}px`;
        container.appendChild(tempWrapper);
        
        const tempSvg = tempWrapper.querySelector('svg') as SVGSVGElement | null;
        if (tempSvg) {
          // Remove existing dots and animations from clone
          tempSvg.querySelectorAll('circle, animateMotion, mpath').forEach(el => el.remove());

          // Manually place dots for this frame
          const progress = i / frameCount;
          this.arrows.forEach(arrow => {
            if (arrow.speed === AnimationSpeed.OFF) return;
            
            const pathEl = document.getElementById(`path-${arrow.id}`) as unknown as SVGPathElement | null;
            if (!pathEl) return;
            
            try {
              const length = pathEl.getTotalLength();
              const point = pathEl.getPointAtLength(length * progress);
              
              const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
              dot.setAttribute('cx', point.x.toString());
              dot.setAttribute('cy', point.y.toString());
              dot.setAttribute('r', '4');
              dot.setAttribute('fill', arrow.dotColor);
              tempSvg.appendChild(dot);
            } catch (e) {}
          });
        }

        const canvas = await html2canvas(container, {
          backgroundColor: '#0c0c14',
          logging: false,
          scale: 1,
          useCORS: true
        });
        frames.push(canvas.toDataURL('image/jpeg', 0.8));
      }

      gifshot.createGIF({
        images: frames,
        gifWidth: bounds.width,
        gifHeight: bounds.height,
        interval: 1 / fps,
        numFrames: frameCount,
        frameDuration: 1,
        sampleInterval: 5,
        numWorkers: 2
      }, (obj: any) => {
        if (!obj.error) {
          const link = document.createElement('a');
          link.download = 'flow-studio-animation.gif';
          link.href = obj.image;
          link.click();
        }
        document.body.removeChild(container);
        btn.innerText = originalText;
        btn.classList.remove('opacity-50');
      });

    } catch (err) {
      console.error(err);
      btn.innerText = originalText;
      btn.classList.remove('opacity-50');
    }
  }
}

new ElectronFlow();

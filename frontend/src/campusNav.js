import FirebaseService from './firebaseService';

// CampusNav AR - Map Builder + AR Navigation
// Complete indoor navigation system with room number markers

// ============================================================================
// GRAPH DATA STRUCTURE
// ============================================================================

let graph = {
    nodes: {},
    edges: [],
    roomToNode: {},
    floorImages: {
        1: '/floor1.png',
        2: '/floor2.png'
    }
};

// ============================================================================
// MAP BUILDER STATE
// ============================================================================

let mapBuilderState = {
    currentFloor: 1,
    mode: 'add-node', // 'add-node', 'add-edge', 'delete'
    selectedNodes: [],
    canvas: null,
    ctx: null,
    floorImage: null,
    clickPosition: null,
    imageOffsetX: 800,
    imageOffsetY: 0
};

// ============================================================================
// AR NAVIGATION STATE
// ============================================================================

let navState = {
    active: false,
    currentNode: null,
    destinationRoom: null,
    path: [],
    pathIndex: 0,
    crowdData: {},
    manualMode: false,
    lastVector: null,
    options: {
        noStairs: false,
        wheelchairOnly: false,
        avoidCrowds: false
    }
};

const miniMapState = {
    canvas: null,
    ctx: null,
    padding: 12,
    bounds: null,
    scale: 1,
    resizeHandler: null,
    floorImages: new Map(),
    displayWidth: null,
    displayHeight: null,
    devicePixelRatio: 1,
    renderHandle: null
};

const DEFAULT_FLOOR_WIDTH = 1200;
const DEFAULT_FLOOR_HEIGHT = 900;
const MINI_MAP_ZOOM_OUT = 0.9;
const MINI_MAP_BOUND_PADDING = 80;

function isCoarsePointerViewport() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return false;
    }
    try {
        return window.matchMedia('(pointer: coarse)').matches;
    } catch (err) {
        return false;
    }
}

function getMiniMapDevicePixelRatio() {
    if (typeof window === 'undefined') {
        return 1;
    }
    const baseDpr = window.devicePixelRatio || 1;
    const narrowViewport = window.innerWidth <= 820 || window.innerHeight <= 600;
    const maxDpr = (narrowViewport || isCoarsePointerViewport()) ? 1.75 : 2.5;
    return Math.min(baseDpr, maxDpr);
}

function getGraphDimensions() {
    const width = (mapBuilderState.canvas && mapBuilderState.canvas.width) || DEFAULT_FLOOR_WIDTH;
    const height = (mapBuilderState.canvas && mapBuilderState.canvas.height) || DEFAULT_FLOOR_HEIGHT;
    return { width, height };
}

function expandMiniMapBounds(bounds) {
    if (!bounds) return null;
    const { width: graphWidth, height: graphHeight } = getGraphDimensions();
    const minX = Math.max(0, bounds.minX - MINI_MAP_BOUND_PADDING);
    const minY = Math.max(0, bounds.minY - MINI_MAP_BOUND_PADDING);
    const maxX = Math.min(graphWidth, bounds.maxX + MINI_MAP_BOUND_PADDING);
    const maxY = Math.min(graphHeight, bounds.maxY + MINI_MAP_BOUND_PADDING);

    return {
        minX,
        minY,
        maxX,
        maxY,
        width: Math.max(maxX - minX, bounds.width),
        height: Math.max(maxY - minY, bounds.height)
    };
}

function initMiniMap() {
    const canvas = document.getElementById('nav-mini-map');
    if (!canvas) {
        return;
    }

    miniMapState.canvas = canvas;
    miniMapState.ctx = canvas.getContext('2d');
    ensureMiniMapDimensions();
    renderMiniMap();

    if (!miniMapState.resizeHandler) {
        miniMapState.resizeHandler = () => {
            if (!miniMapState.canvas) return;
            queueMiniMapRender();
        };
        window.addEventListener('resize', miniMapState.resizeHandler);
    }
}

function getMiniMapNodes() {
    return Object.values(graph.nodes).filter(node =>
        Number.isFinite(node.x) && Number.isFinite(node.y)
    );
}

function getMiniMapFocusNodes(allNodes) {
    const nodeMap = new Map();
    const addNodeById = (nodeId) => {
        const node = graph.nodes[nodeId];
        if (!node) return;
        if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) return;
        if (!nodeMap.has(nodeId)) {
            nodeMap.set(nodeId, node);
        }
    };

    if (navState.active) {
        if (navState.currentNode) {
            addNodeById(navState.currentNode);
            const neighbors = graph.nodes[navState.currentNode]?.neighbors || [];
            neighbors.forEach(addNodeById);
        }

        if (Array.isArray(navState.path) && navState.path.length) {
            navState.path.forEach(addNodeById);
        }

        const destinationNodeId = graph.roomToNode[navState.destinationRoom];
        if (destinationNodeId) {
            addNodeById(destinationNodeId);
        }

        if (nodeMap.size >= 2) {
            return Array.from(nodeMap.values());
        }
    }

    if (nodeMap.size === 1) {
        const first = nodeMap.values().next().value;
        const sameFloor = allNodes
            .filter(node => node.floor === first.floor && node.id !== first.id)
            .sort((a, b) => {
                const distA = Math.hypot(a.x - first.x, a.y - first.y);
                const distB = Math.hypot(b.x - first.x, b.y - first.y);
                return distA - distB;
            })
            .slice(0, 3);
        sameFloor.forEach(node => nodeMap.set(node.id, node));
        return Array.from(nodeMap.values());
    }

    if (allNodes && allNodes.length) {
        return allNodes;
    }

    return [];
}

function ensureMiniMapDimensions() {
    const canvas = miniMapState.canvas;
    if (!canvas) return;

    const ctx = miniMapState.ctx;
    const attrWidth = parseInt(canvas.getAttribute('width'), 10) || 260;
    const attrHeight = parseInt(canvas.getAttribute('height'), 10) || 180;
    const width = Math.max(Math.round(canvas.clientWidth || attrWidth), 120);
    const height = Math.max(Math.round(canvas.clientHeight || attrHeight), 140);
    const dpr = getMiniMapDevicePixelRatio();
    const scaledWidth = Math.round(width * dpr);
    const scaledHeight = Math.round(height * dpr);

    miniMapState.displayWidth = width;
    miniMapState.displayHeight = height;
    miniMapState.devicePixelRatio = dpr;

    if (canvas.style.width !== `${width}px`) {
        canvas.style.width = `${width}px`;
    }
    if (canvas.style.height !== `${height}px`) {
        canvas.style.height = `${height}px`;
    }

    if (canvas.width !== scaledWidth || canvas.height !== scaledHeight) {
        canvas.width = scaledWidth;
        canvas.height = scaledHeight;
    }

    if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.scale(dpr, dpr);
    }
}

function getMiniMapFloor(nodes) {
    if (navState.currentNode) {
        const node = graph.nodes[navState.currentNode];
        if (node && typeof node.floor !== 'undefined') {
            return node.floor;
        }
    }

    if (Array.isArray(navState.path) && navState.path.length) {
        for (let i = 0; i < navState.path.length; i += 1) {
            const node = graph.nodes[navState.path[i]];
            if (node && typeof node.floor !== 'undefined') {
                return node.floor;
            }
        }
    }

    const destinationNodeId = graph.roomToNode[navState.destinationRoom];
    if (destinationNodeId) {
        const destNode = graph.nodes[destinationNodeId];
        if (destNode && typeof destNode.floor !== 'undefined') {
            return destNode.floor;
        }
    }

    for (let i = 0; i < nodes.length; i += 1) {
        if (typeof nodes[i].floor !== 'undefined') {
            return nodes[i].floor;
        }
    }

    return null;
}

function getMiniMapFloorImage(floor) {
    if (!floor) return null;
    const floorImages = graph.floorImages || {};
    const src = floorImages[floor];
    if (!src) return null;

    const cached = miniMapState.floorImages.get(floor);
    if (cached && cached.loaded && cached.image) {
        return cached.image;
    }

    if (cached && cached.loading) {
        return null;
    }

    const image = new Image();
    miniMapState.floorImages.set(floor, { image, loading: true, loaded: false });
    image.onload = () => {
        miniMapState.floorImages.set(floor, { image, loading: false, loaded: true });
        queueMiniMapRender();
    };
    image.onerror = () => {
        miniMapState.floorImages.set(floor, { image: null, loading: false, loaded: false, error: true });
    };
    image.src = src;

    return null;
}

function computeMiniMapBounds(nodes) {
    if (!nodes.length) {
        return null;
    }

    const xs = nodes.map(node => node.x);
    const ys = nodes.map(node => node.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    return {
        minX,
        maxX,
        minY,
        maxY,
        width: Math.max(maxX - minX, 1),
        height: Math.max(maxY - minY, 1)
    };
}

function drawMiniMapMessage(text) {
    const ctx = miniMapState.ctx;
    const canvas = miniMapState.canvas;
    if (!ctx || !canvas) return;
    const dpr = miniMapState.devicePixelRatio || window.devicePixelRatio || 1;
    const width = miniMapState.displayWidth || Math.round((canvas.clientWidth || canvas.width / dpr || 0));
    const height = miniMapState.displayHeight || Math.round((canvas.clientHeight || canvas.height / dpr || 0));
    ctx.fillStyle = '#7f8c8d';
    ctx.font = '12px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, width / 2, height / 2);
}

function renderMiniMap() {
    const canvas = miniMapState.canvas;
    const ctx = miniMapState.ctx;
    if (!canvas || !ctx) {
        return;
    }

    ensureMiniMapDimensions();

    const imageOffsetX = Number(mapBuilderState.imageOffsetX) || 0;
    const imageOffsetY = Number(mapBuilderState.imageOffsetY) || 0;
    const dpr = miniMapState.devicePixelRatio || window.devicePixelRatio || 1;
    const width = miniMapState.displayWidth || Math.max(Math.round(canvas.width / dpr), 1);
    const height = miniMapState.displayHeight || Math.max(Math.round(canvas.height / dpr), 1);

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#f9fbff';
    ctx.fillRect(0, 0, width, height);

    const allNodes = getMiniMapNodes();
    if (!allNodes.length) {
        drawMiniMapMessage('Load a map to preview routes');
        return;
    }

    let focusNodes = getMiniMapFocusNodes(allNodes);
    if (!focusNodes.length) {
        drawMiniMapMessage('No nodes available');
        return;
    }

    const floor = getMiniMapFloor(focusNodes);
    const floorSpecificNodes = floor
        ? focusNodes.filter(node => node.floor === floor)
        : focusNodes;

    if (floorSpecificNodes.length) {
        focusNodes = floorSpecificNodes;
    }

    let bounds = computeMiniMapBounds(focusNodes);
    if (!bounds) {
        drawMiniMapMessage('Map bounds unavailable');
        return;
    }

    const expandedBounds = expandMiniMapBounds(bounds);
    if (expandedBounds) {
        bounds = expandedBounds;
    }

    miniMapState.bounds = bounds;
    const drawableWidth = Math.max(width - miniMapState.padding * 2, 10);
    const drawableHeight = Math.max(height - miniMapState.padding * 2, 10);
    const scaleX = drawableWidth / bounds.width;
    const scaleY = drawableHeight / bounds.height;
    const baseScale = Math.min(scaleX, scaleY);
    miniMapState.scale = Math.max(baseScale * MINI_MAP_ZOOM_OUT, baseScale * 0.5);

    const drawingWidth = bounds.width * miniMapState.scale;
    const drawingHeight = bounds.height * miniMapState.scale;
    const offsetX = (width - drawingWidth) / 2 - bounds.minX * miniMapState.scale;
    const offsetY = (height - drawingHeight) / 2 - bounds.minY * miniMapState.scale;

    const project = (node) => ({
        x: node.x * miniMapState.scale + offsetX,
        y: node.y * miniMapState.scale + offsetY
    });

    const activeFloor = floor;
    const floorImage = getMiniMapFloorImage(activeFloor);
    if (floorImage && floorImage.complete && floorImage.naturalWidth > 0) {
        const { width: graphWidth, height: graphHeight } = getGraphDimensions();
        const sampleScaleX = floorImage.naturalWidth / graphWidth;
        const sampleScaleY = floorImage.naturalHeight / graphHeight;

        const srcX = Math.max(0, bounds.minX * sampleScaleX);
        const srcY = Math.max(0, bounds.minY * sampleScaleY);
        const srcW = Math.min(floorImage.naturalWidth - srcX, bounds.width * sampleScaleX);
        const srcH = Math.min(floorImage.naturalHeight - srcY, bounds.height * sampleScaleY);

        const destOffsetX = offsetX + imageOffsetX * miniMapState.scale;
        const destOffsetY = offsetY + imageOffsetY * miniMapState.scale;

        const previousSmoothing = ctx.imageSmoothingEnabled;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = 0.92;
        ctx.drawImage(
            floorImage,
            srcX,
            srcY,
            srcW,
            srcH,
            destOffsetX,
            destOffsetY,
            drawingWidth,
            drawingHeight
        );
        ctx.restore();
        ctx.imageSmoothingEnabled = previousSmoothing;
    }

    const drawnEdges = new Set();
    ctx.strokeStyle = '#d0d7de';
    ctx.lineWidth = 1.2;
    graph.edges.forEach(edge => {
        const fromNode = graph.nodes[edge.from];
        const toNode = graph.nodes[edge.to];
        if (!fromNode || !toNode) return;
        if (activeFloor && (fromNode.floor !== activeFloor || toNode.floor !== activeFloor)) return;
        if (!Number.isFinite(fromNode.x) || !Number.isFinite(fromNode.y) ||
            !Number.isFinite(toNode.x) || !Number.isFinite(toNode.y)) {
            return;
        }
        const key = edge.from < edge.to ? `${edge.from}_${edge.to}` : `${edge.to}_${edge.from}`;
        if (drawnEdges.has(key)) return;
        drawnEdges.add(key);
        const start = project(fromNode);
        const end = project(toNode);
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
    });

    const path = Array.isArray(navState.path) ? navState.path : [];
    if (path.length > 1) {
        ctx.strokeStyle = '#3498db';
        ctx.lineWidth = 2.4;
        for (let i = 0; i < path.length - 1; i += 1) {
            const fromNode = graph.nodes[path[i]];
            const toNode = graph.nodes[path[i + 1]];
            if (!fromNode || !toNode) continue;
            if (activeFloor && (fromNode.floor !== activeFloor || toNode.floor !== activeFloor)) continue;
            const start = project(fromNode);
            const end = project(toNode);
            ctx.beginPath();
            ctx.moveTo(start.x, start.y);
            ctx.lineTo(end.x, end.y);
            ctx.stroke();
        }
    }

    const pathSet = new Set(path);
    const destinationNodeId = graph.roomToNode[navState.destinationRoom];
    const nodesToRender = activeFloor
        ? allNodes.filter(node => node.floor === activeFloor)
        : allNodes;

    nodesToRender.forEach(node => {
        const point = project(node);
        let radius = 3;
        let fill = '#95a5a6';

        if (node.hidden && !pathSet.has(node.id)) {
            fill = '#cfd8dc';
        }

        if (pathSet.has(node.id)) {
            fill = '#2980b9';
            radius = 3.8;
        }

        if (destinationNodeId && node.id === destinationNodeId) {
            fill = '#2ecc71';
            radius = 4.4;
        }

        if (navState.currentNode && node.id === navState.currentNode) {
            fill = '#e74c3c';
            radius = 5.2;
        }

        ctx.beginPath();
        ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
    });

    if (!navState.active) {
        ctx.fillStyle = 'rgba(44, 62, 80, 0.75)';
        ctx.font = '11px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('Start navigation to highlight the route', 12, height - 10);
    }
}

function queueMiniMapRender() {
    if (!miniMapState) {
        return;
    }
    if (miniMapState.renderHandle) {
        return;
    }
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        renderMiniMap();
        return;
    }
    miniMapState.renderHandle = window.requestAnimationFrame(() => {
        miniMapState.renderHandle = null;
        renderMiniMap();
    });
}

function isRoomNode(nodeId) {
    const node = graph.nodes[nodeId];
    return Boolean(node && node.type === 'room');
}

function normalizeVector(vector) {
    if (!vector) return null;
    const magnitude = Math.hypot(vector.dx, vector.dy) || 0;
    if (!magnitude) return null;
    return {
        dx: vector.dx / magnitude,
        dy: vector.dy / magnitude
    };
}

function getDirectionVector(fromNode, toNode) {
    if (!fromNode || !toNode) return null;
    return normalizeVector({
        dx: toNode.x - fromNode.x,
        dy: toNode.y - fromNode.y
    });
}

function getRelativeTurn(vector) {
    if (!navState.lastVector) return null;
    if (!vector) return null;
    const prev = normalizeVector(navState.lastVector);
    const dot = prev.dx * vector.dx + prev.dy * vector.dy;
    const cross = prev.dy * vector.dx - prev.dx * vector.dy; // invert sign because screen Y grows downward
    const angle = Math.atan2(cross, dot) * (180 / Math.PI);
    const absAngle = Math.abs(angle);
    if (absAngle < 25) return 'straight';
    return angle > 0 ? 'left' : 'right';
}

function describeTurn(vector) {
    if (!vector) return '';
    const relative = getRelativeTurn(vector);
    if (!relative) return 'keep moving forward';
    if (relative === 'straight') return 'keep straight';
    if (relative === 'left') return 'turn left';
    if (relative === 'right') return 'turn right';
    return 'keep straight';
}

function buildPortalIndex() {
    const index = {};
    Object.values(graph.nodes).forEach(node => {
        if (node.portalFor) {
            index[node.portalFor] = node.id;
        }
    });
    return index;
}

function createPortalNode(roomId) {
    const roomNode = graph.nodes[roomId];
    if (!roomNode) return null;

    const baseId = `portal_${roomId}`;
    let portalId = baseId;
    let counter = 1;
    while (graph.nodes[portalId]) {
        portalId = `${baseId}_${counter}`;
        counter += 1;
    }

    graph.nodes[portalId] = {
        id: portalId,
        type: 'junction',
        floor: roomNode.floor,
        x: roomNode.x + 8,
        y: roomNode.y,
        neighbors: [],
        hidden: true,
        portalFor: roomId
    };

    return portalId;
}

function ensurePortalForRoom(roomId, portalIndex) {
    if (!portalIndex[roomId]) {
        portalIndex[roomId] = createPortalNode(roomId);
    }
    return portalIndex[roomId];
}

function edgeExists(fromId, toId) {
    return graph.edges.some(edge => edge.from === fromId && edge.to === toId);
}

function addPortalEdge(roomId, portalId, direction) {
    if (!roomId || !portalId) return;
    if (direction === 'roomToPortal') {
        if (edgeExists(roomId, portalId)) return;
        graph.edges.push({
            from: roomId,
            to: portalId,
            distance: 1,
            via: 'door',
            segmentId: `seg_${roomId}_${portalId}`,
            wheelchairAccessible: true,
            portalLink: true
        });
    } else if (direction === 'portalToRoom') {
        if (edgeExists(portalId, roomId)) return;
        graph.edges.push({
            from: portalId,
            to: roomId,
            distance: 1,
            via: 'door',
            segmentId: `seg_${portalId}_${roomId}`,
            wheelchairAccessible: true,
            portalLink: true
        });
    }
}

function rebuildNeighbors() {
    Object.values(graph.nodes).forEach(node => {
        node.neighbors = [];
    });

    graph.edges.forEach(edge => {
        const fromNode = graph.nodes[edge.from];
        if (fromNode && !fromNode.neighbors.includes(edge.to)) {
            fromNode.neighbors.push(edge.to);
        }
    });
}

function removePortalForRoom(roomId) {
    if (!roomId) return;
    const portalEntry = Object.entries(graph.nodes).find(([, node]) => node.portalFor === roomId);
    if (!portalEntry) return;

    const [portalId] = portalEntry;
    delete graph.nodes[portalId];
    graph.edges = graph.edges.filter(edge => edge.from !== portalId && edge.to !== portalId);
}

function sanitizeGraphStructure() {
    if (!graph || !graph.nodes || !Array.isArray(graph.edges)) {
        return;
    }

    const portalIndex = buildPortalIndex();

    const rewireEdgeEndpoint = (edge, key) => {
        const nodeId = edge[key];
        if (!nodeId || edge.portalLink) return;
        if (!isRoomNode(nodeId)) return;

        const portalId = ensurePortalForRoom(nodeId, portalIndex);
        if (portalId) {
            edge[key] = portalId;
        }
    };

    graph.edges.forEach(edge => {
        rewireEdgeEndpoint(edge, 'from');
        rewireEdgeEndpoint(edge, 'to');
    });

    Object.entries(portalIndex).forEach(([roomId, portalId]) => {
        addPortalEdge(roomId, portalId, 'roomToPortal');
        addPortalEdge(roomId, portalId, 'portalToRoom');
    });

    rebuildNeighbors();
}

function updateManualNextButtonState() {
    const manualNextButton = document.getElementById('manual-next-step');
    if (!manualNextButton) return;

    const hasNextStep = Array.isArray(navState.path) &&
        navState.path.length > 1 &&
        navState.pathIndex < navState.path.length - 1;
        const enabled = navState.active && navState.manualMode && hasNextStep;
    manualNextButton.disabled = !enabled;
}

// ============================================================================
// INITIALIZATION
// ============================================================================

console.log('campusNav.js module loaded at:', new Date().toISOString());

function initApp() {
    console.log('=== CampusNav AR initializing ===');
    console.log('Document ready state:', document.readyState);
    
    try {
        console.log('Calling initMapBuilder...');
        initMapBuilder();
        
        console.log('Calling initARNavigation...');
        initARNavigation();
        
        console.log('Calling initModeSwitching...');
        initModeSwitching();
        
        console.log('Loading campus graph...');
        loadCampusGraph();
        
        console.log('=== Initialization complete ===');
    } catch (error) {
        console.error('Initialization failed:', error);
    }
}

export function initCampusNavApp() {
    initApp();
}

// ============================================================================
// MODE SWITCHING
// ============================================================================

function initModeSwitching() {
    const tabs = document.querySelectorAll('.mode-tab');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const mode = tab.dataset.mode;
            switchMode(mode);
        });
    });
}

function switchMode(mode) {
    // Update tabs
    document.querySelectorAll('.mode-tab').forEach(t => t.classList.remove('active'));
    document.querySelector(`[data-mode="${mode}"]`).classList.add('active');
    
    // Show/hide modes
    document.getElementById('map-builder-mode').classList.remove('active');
    document.getElementById('ar-nav-mode').classList.remove('active');
    
    if (mode === 'map-builder') {
        document.getElementById('map-builder-mode').classList.add('active');
        setTimeout(() => drawMap(), 100);
    } else if (mode === 'ar-nav') {
        document.getElementById('ar-nav-mode').classList.add('active');
        populateDestinations();
    }
}

// ============================================================================
// MAP BUILDER
// ============================================================================

function initMapBuilder() {
    const canvas = document.getElementById('map-canvas');
    if (!canvas) {
        console.error('Canvas element not found!');
        const canvasStatus = document.getElementById('canvas-status');
        if (canvasStatus) {
            canvasStatus.textContent = 'Canvas: Element not found';
            canvasStatus.style.color = 'red';
        }
        return;
    }
    
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
        console.error('Could not get canvas context!');
        const canvasStatus = document.getElementById('canvas-status');
        if (canvasStatus) {
            canvasStatus.textContent = 'Canvas: Context not available';
            canvasStatus.style.color = 'red';
        }
        return;
    }
    
    console.log('Canvas initialized:', canvas.width, 'x', canvas.height);
    mapBuilderState.canvas = canvas;
    mapBuilderState.ctx = ctx;
    
    // Update debug panel
    const canvasStatus = document.getElementById('canvas-status');
    if (canvasStatus) {
        canvasStatus.textContent = `Canvas: ${canvas.width}x${canvas.height} ready`;
        canvasStatus.style.color = 'green';
    }
    
    // Floor selection
    document.getElementById('floor-select').addEventListener('change', (e) => {
        mapBuilderState.currentFloor = parseInt(e.target.value);
        loadFloorImage();
    });

    const offsetXInput = document.getElementById('floor-offset-x');
    const offsetYInput = document.getElementById('floor-offset-y');
    if (offsetXInput && offsetYInput) {
        const syncOffsetInputs = () => {
            const offsetX = Number.isFinite(parseFloat(offsetXInput.value)) ? parseFloat(offsetXInput.value) : 0;
            const offsetY = Number.isFinite(parseFloat(offsetYInput.value)) ? parseFloat(offsetYInput.value) : 0;
            mapBuilderState.imageOffsetX = offsetX;
            mapBuilderState.imageOffsetY = offsetY;
            drawMap();
            queueMiniMapRender();
        };
        offsetXInput.value = mapBuilderState.imageOffsetX;
        offsetYInput.value = mapBuilderState.imageOffsetY;
        offsetXInput.addEventListener('input', syncOffsetInputs);
        offsetYInput.addEventListener('input', syncOffsetInputs);
    }
    
    // Mode buttons
    document.getElementById('add-node-mode').addEventListener('click', () => setMapMode('add-node'));
    document.getElementById('add-edge-mode').addEventListener('click', () => setMapMode('add-edge'));
    document.getElementById('delete-mode').addEventListener('click', () => setMapMode('delete'));
    
    // Canvas click
    canvas.addEventListener('click', handleCanvasClick);
    
    // Upload floorplan
    const uploadBtn = document.getElementById('upload-floorplan');
    const uploadInput = document.getElementById('floorplan-upload');
    
    if (uploadBtn && uploadInput) {
        uploadBtn.addEventListener('click', () => {
            console.log('Upload button clicked');
            uploadInput.click();
        });
        
        uploadInput.addEventListener('change', handleFloorplanUpload);
        console.log('Upload handlers attached');
    } else {
        console.error('Upload elements not found!');
    }
    
    // Export/Import
    document.getElementById('export-graph').addEventListener('click', exportGraph);
    document.getElementById('import-graph').addEventListener('click', () => {
        document.getElementById('graph-upload').click();
    });
    document.getElementById('graph-upload').addEventListener('change', importGraph);
    
    // Sample data
    document.getElementById('load-sample').addEventListener('click', loadSampleGraph);
    
    // Debug reload
    const debugReloadBtn = document.getElementById('debug-reload');
    if (debugReloadBtn) {
        debugReloadBtn.addEventListener('click', () => {
            console.log('Debug: Force reload image');
            loadFloorImage();
        });
    }
    
    // Node modal
    document.getElementById('create-node').addEventListener('click', createNodeFromModal);
    document.getElementById('cancel-node').addEventListener('click', () => {
        document.getElementById('node-modal').classList.remove('active');
    });
    
    // Edge modal
    document.getElementById('create-edge').addEventListener('click', createEdgeFromModal);
    document.getElementById('cancel-edge').addEventListener('click', () => {
        document.getElementById('edge-modal').classList.remove('active');
        mapBuilderState.selectedNodes = [];
        drawMap();
    });
    
    loadFloorImage();
}

function setMapMode(mode) {
    mapBuilderState.mode = mode;
    mapBuilderState.selectedNodes = [];
    
    document.querySelectorAll('#map-controls .btn-primary, #map-controls .btn-secondary')
        .forEach(btn => btn.classList.replace('btn-primary', 'btn-secondary'));
    
    if (mode === 'add-node') {
        document.getElementById('add-node-mode').classList.replace('btn-secondary', 'btn-primary');
        document.getElementById('mode-status').textContent = 'Click map to add nodes';
    } else if (mode === 'add-edge') {
        document.getElementById('add-edge-mode').classList.replace('btn-secondary', 'btn-primary');
        document.getElementById('mode-status').textContent = 'Click two nodes to connect';
    } else if (mode === 'delete') {
        document.getElementById('delete-mode').classList.replace('btn-secondary', 'btn-primary');
        document.getElementById('mode-status').textContent = 'Click node/edge to delete';
    }
    
    drawMap();
}

function loadFloorImage() {
    const floor = mapBuilderState.currentFloor;
    const imagePath = graph.floorImages[floor];
    
    console.log('Loading floor image:', imagePath);
    
    const img = new Image();
    img.crossOrigin = 'anonymous'; // Allow CORS
    img.onload = () => {
        console.log('Floor image loaded successfully:', imagePath);
        mapBuilderState.floorImage = img;
        // Update debug panel
        const imageStatus = document.getElementById('image-status');
        if (imageStatus) {
            imageStatus.textContent = `Image: ${img.width}x${img.height} loaded`;
            imageStatus.style.color = 'green';
        }
        drawMap();
    };
    img.onerror = (err) => {
        console.error('Floor image not found:', imagePath, err);
        mapBuilderState.floorImage = null;
        // Update debug panel
        const imageStatus = document.getElementById('image-status');
        if (imageStatus) {
            imageStatus.textContent = 'Image: Load failed';
            imageStatus.style.color = 'red';
        }
        drawMap();
    };
    // Add timestamp to prevent caching issues
    img.src = imagePath + '?t=' + Date.now();
}

function handleFloorplanUpload(e) {
    const file = e.target.files[0];
    if (!file) {
        console.log('No file selected');
        return;
    }
    
    console.log('Uploading floor plan:', file.name, file.type, file.size);
    
    const reader = new FileReader();
    reader.onload = (event) => {
        console.log('File read successfully, loading image...');
        const img = new Image();
        img.onload = () => {
            console.log('Image loaded, dimensions:', img.width, 'x', img.height);
            mapBuilderState.floorImage = img;
            graph.floorImages[mapBuilderState.currentFloor] = event.target.result;
            // Update debug panel
            const imageStatus = document.getElementById('image-status');
            if (imageStatus) {
                imageStatus.textContent = `Image: ${img.width}x${img.height} uploaded`;
                imageStatus.style.color = 'green';
            }
            drawMap();
            alert('Floor plan uploaded successfully!');
        };
        img.onerror = (err) => {
            console.error('Error loading uploaded image:', err);
            alert('Error loading image. Please try a different file.');
        };
        img.src = event.target.result;
    };
    reader.onerror = (err) => {
        console.error('Error reading file:', err);
        alert('Error reading file. Please try again.');
    };
    reader.readAsDataURL(file);
}

function handleCanvasClick(e) {
    const rect = mapBuilderState.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    if (mapBuilderState.mode === 'add-node') {
        mapBuilderState.clickPosition = { x, y };
        showNodeModal();
    } else if (mapBuilderState.mode === 'add-edge') {
        const node = getNodeAtPosition(x, y);
        if (node) {
            mapBuilderState.selectedNodes.push(node.id);
            if (mapBuilderState.selectedNodes.length === 2) {
                showEdgeModal();
            } else {
                drawMap();
            }
        }
    } else if (mapBuilderState.mode === 'delete') {
        const node = getNodeAtPosition(x, y);
        if (node) {
            deleteNode(node.id);
        }
    }
}

function getNodeAtPosition(x, y) {
    const floor = mapBuilderState.currentFloor;
    for (const nodeId in graph.nodes) {
        const node = graph.nodes[nodeId];
        if (node.floor === floor && !node.hidden) {
            const dist = Math.sqrt((node.x - x) ** 2 + (node.y - y) ** 2);
            if (dist < 15) return node;
        }
    }
    return null;
}

function showNodeModal() {
    document.getElementById('node-floor').value = mapBuilderState.currentFloor;
    document.getElementById('node-id').value = '';
    document.getElementById('node-room-number').value = '';
    document.getElementById('node-modal').classList.add('active');
}

function createNodeFromModal() {
    const id = document.getElementById('node-id').value.trim();
    const type = document.getElementById('node-type').value;
    const roomNumber = document.getElementById('node-room-number').value.trim();
    const floor = parseInt(document.getElementById('node-floor').value);
    
    if (!id) {
        alert('Node ID required');
        return;
    }
    
    if (graph.nodes[id]) {
        alert('Node ID already exists');
        return;
    }
    
    const node = {
        id,
        type,
        floor,
        x: mapBuilderState.clickPosition.x,
        y: mapBuilderState.clickPosition.y,
        neighbors: []
    };
    
    if (roomNumber) {
        node.roomNumber = roomNumber;
        graph.roomToNode[roomNumber] = id;
    }
    
    graph.nodes[id] = node;
    document.getElementById('node-modal').classList.remove('active');
    updateStats();
    drawMap();
}

function showEdgeModal() {
    const [from, to] = mapBuilderState.selectedNodes;
    document.getElementById('edge-from').textContent = from;
    document.getElementById('edge-to').textContent = to;
    document.getElementById('edge-modal').classList.add('active');
}

function createEdgeFromModal() {
    const [from, to] = mapBuilderState.selectedNodes;
    const distance = parseFloat(document.getElementById('edge-distance').value);
    const via = document.getElementById('edge-via').value;
    const wheelchairAccessible = document.getElementById('edge-wheelchair').value === 'true';
    
    const segmentId = `seg_${from}_${to}`;
    
    // Add edge
    graph.edges.push({
        from,
        to,
        distance,
        via,
        segmentId,
        wheelchairAccessible
    });
    
    // Add reverse edge
    graph.edges.push({
        from: to,
        to: from,
        distance,
        via,
        segmentId: `seg_${to}_${from}`,
        wheelchairAccessible
    });
    
    // Update neighbors
    if (!graph.nodes[from].neighbors.includes(to)) {
        graph.nodes[from].neighbors.push(to);
    }
    if (!graph.nodes[to].neighbors.includes(from)) {
        graph.nodes[to].neighbors.push(from);
    }
    
    sanitizeGraphStructure();
    
    document.getElementById('edge-modal').classList.remove('active');
    mapBuilderState.selectedNodes = [];
    updateStats();
    drawMap();
}

function deleteNode(nodeId) {
    if (!confirm(`Delete node ${nodeId}?`)) return;
    
    const node = graph.nodes[nodeId];
    const wasRoom = node && node.type === 'room';
    // Remove node
    delete graph.nodes[nodeId];
    if (wasRoom) {
        removePortalForRoom(nodeId);
    }
    
    // Remove from roomToNode
    for (const room in graph.roomToNode) {
        if (graph.roomToNode[room] === nodeId) {
            delete graph.roomToNode[room];
        }
    }
    
    // Remove edges
    graph.edges = graph.edges.filter(e => e.from !== nodeId && e.to !== nodeId);
    
    // Remove from neighbors
    Object.values(graph.nodes).forEach(node => {
        node.neighbors = node.neighbors.filter(n => n !== nodeId);
    });
    
    updateStats();
    sanitizeGraphStructure();
    drawMap();
}

function drawMap() {
    const ctx = mapBuilderState.ctx;
    const canvas = mapBuilderState.canvas;
    const floor = mapBuilderState.currentFloor;
    
    if (!ctx || !canvas) {
        console.error('Canvas not initialized!');
        return;
    }
    
    // Clear
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Draw background
    const imageOffsetX = Number(mapBuilderState.imageOffsetX) || 0;
    const imageOffsetY = Number(mapBuilderState.imageOffsetY) || 0;
    ctx.fillStyle = '#34495e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (mapBuilderState.floorImage) {
        console.log('Drawing floor image...');
        try {
            ctx.save();
            ctx.translate(imageOffsetX, imageOffsetY);
            ctx.drawImage(mapBuilderState.floorImage, 0, 0, canvas.width, canvas.height);
            ctx.restore();
        } catch (err) {
            console.error('Error drawing image:', err);
            ctx.fillStyle = '#e74c3c';
            ctx.font = '16px Arial';
            ctx.textAlign = 'center';
            ctx.fillText('Error loading image', canvas.width / 2, canvas.height / 2);
        }
    } else {
        ctx.fillStyle = '#7f8c8d';
        ctx.font = '20px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(`Floor ${floor} - No image loaded`, canvas.width / 2, canvas.height / 2);
        ctx.font = '14px Arial';
        ctx.fillText('Upload an image or click "Load Sample"', canvas.width / 2, canvas.height / 2 + 30);
    }
    
    // Draw edges for current floor
    ctx.strokeStyle = '#3498db';
    ctx.lineWidth = 2;
    graph.edges.forEach(edge => {
        const fromNode = graph.nodes[edge.from];
        const toNode = graph.nodes[edge.to];
        if (fromNode && toNode && fromNode.floor === floor && toNode.floor === floor) {
            ctx.beginPath();
            ctx.moveTo(fromNode.x, fromNode.y);
            ctx.lineTo(toNode.x, toNode.y);
            ctx.stroke();
        }
    });
    
    // Draw nodes for current floor
    Object.values(graph.nodes).forEach(node => {
        if (node.floor === floor && !node.hidden) {
            const isSelected = mapBuilderState.selectedNodes.includes(node.id);
            
            // Node circle
            ctx.beginPath();
            ctx.arc(node.x, node.y, isSelected ? 10 : 8, 0, Math.PI * 2);
            ctx.fillStyle = isSelected ? '#f39c12' : (node.type === 'room' ? '#e74c3c' : '#2ecc71');
            ctx.fill();
            ctx.strokeStyle = 'white';
            ctx.lineWidth = 2;
            ctx.stroke();
            
            // Label
            ctx.fillStyle = 'rgba(0,0,0,0.8)';
            ctx.fillRect(node.x - 30, node.y - 25, 60, 16);
            ctx.fillStyle = 'white';
            ctx.font = '11px Arial';
            ctx.textAlign = 'center';
            ctx.fillText(node.id, node.x, node.y - 14);
        }
    });

    queueMiniMapRender();
}

function updateStats() {
    const nodeCount = Object.values(graph.nodes).filter(node => !node.hidden).length;
    const edgeCount = graph.edges.length / 2; // Divide by 2 for bidirectional
    document.getElementById('node-count').textContent = nodeCount;
    document.getElementById('edge-count').textContent = edgeCount;
}

function exportGraph() {
    const dataStr = JSON.stringify(graph, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'campus-graph.json';
    a.click();
    URL.revokeObjectURL(url);
}

function importGraph(e) {
    const file = e.target.files[0];
    if (!file) return;
    
    const reader = new FileReader();
    reader.onload = (event) => {
        try {
            graph = JSON.parse(event.target.result);
            sanitizeGraphStructure();
            updateStats();
            loadFloorImage();
            queueMiniMapRender();
            alert('Graph imported successfully');
        } catch (err) {
            alert('Error importing graph: ' + err.message);
        }
    };
    reader.readAsText(file);
}

async function loadCampusGraph() {
    try {
        console.log('Fetching campus-graph.json...');
        const response = await fetch('/campus-graph.json');
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: Failed to load campus-graph.json`);
        }
        graph = await response.json();
        sanitizeGraphStructure();
        console.log('Campus graph loaded successfully');
        console.log('Nodes:', Object.keys(graph.nodes).length);
        console.log('Edges:', graph.edges.length);
        populateDestinations();
        queueMiniMapRender();
    } catch (error) {
        console.error('Failed to load campus graph:', error);
        console.log('Falling back to sample graph');
        loadSampleGraph();
    }
}

function loadSampleGraph() {
    graph = {
        nodes: {
            "104": { id: "104", type: "room", floor: 1, x: 150, y: 200, neighbors: ["junction_A1"], roomNumber: "104" },
            "101": { id: "101", type: "room", floor: 1, x: 150, y: 400, neighbors: ["junction_A1"], roomNumber: "101" },
            "junction_A1": { id: "junction_A1", type: "junction", floor: 1, x: 300, y: 300, neighbors: ["104", "101", "stair_1_2"] },
            "stair_1_2": { id: "stair_1_2", type: "stairs", floor: 1, x: 450, y: 300, neighbors: ["junction_A1", "stair_2_1"] },
            "stair_2_1": { id: "stair_2_1", type: "stairs", floor: 2, x: 450, y: 300, neighbors: ["stair_1_2", "junction_B2"] },
            "junction_B2": { id: "junction_B2", type: "junction", floor: 2, x: 600, y: 300, neighbors: ["stair_2_1", "210", "202"] },
            "210": { id: "210", type: "room", floor: 2, x: 750, y: 200, neighbors: ["junction_B2"], roomNumber: "210" },
            "202": { id: "202", type: "room", floor: 2, x: 750, y: 400, neighbors: ["junction_B2"], roomNumber: "202" },
            "elev_1": { id: "elev_1", type: "elevator", floor: 1, x: 300, y: 500, neighbors: ["junction_A1", "elev_2"] },
            "elev_2": { id: "elev_2", type: "elevator", floor: 2, x: 300, y: 500, neighbors: ["elev_1", "junction_B2"] }
        },
        edges: [
            { from: "104", to: "junction_A1", distance: 10, via: "hallway", segmentId: "seg_104_A1", wheelchairAccessible: true },
            { from: "junction_A1", to: "104", distance: 10, via: "hallway", segmentId: "seg_A1_104", wheelchairAccessible: true },
            { from: "101", to: "junction_A1", distance: 10, via: "hallway", segmentId: "seg_101_A1", wheelchairAccessible: true },
            { from: "junction_A1", to: "101", distance: 10, via: "hallway", segmentId: "seg_A1_101", wheelchairAccessible: true },
            { from: "junction_A1", to: "stair_1_2", distance: 15, via: "hallway", segmentId: "seg_A1_stair", wheelchairAccessible: true },
            { from: "stair_1_2", to: "junction_A1", distance: 15, via: "hallway", segmentId: "seg_stair_A1", wheelchairAccessible: true },
            { from: "stair_1_2", to: "stair_2_1", distance: 5, via: "stairs", segmentId: "seg_stair_1_2", wheelchairAccessible: false },
            { from: "stair_2_1", to: "stair_1_2", distance: 5, via: "stairs", segmentId: "seg_stair_2_1", wheelchairAccessible: false },
            { from: "stair_2_1", to: "junction_B2", distance: 12, via: "hallway", segmentId: "seg_stair2_B2", wheelchairAccessible: true },
            { from: "junction_B2", to: "stair_2_1", distance: 12, via: "hallway", segmentId: "seg_B2_stair2", wheelchairAccessible: true },
            { from: "junction_B2", to: "210", distance: 8, via: "hallway", segmentId: "seg_B2_210", wheelchairAccessible: true },
            { from: "210", to: "junction_B2", distance: 8, via: "hallway", segmentId: "seg_210_B2", wheelchairAccessible: true },
            { from: "junction_B2", to: "202", distance: 8, via: "hallway", segmentId: "seg_B2_202", wheelchairAccessible: true },
            { from: "202", to: "junction_B2", distance: 8, via: "hallway", segmentId: "seg_202_B2", wheelchairAccessible: true },
            { from: "junction_A1", to: "elev_1", distance: 8, via: "hallway", segmentId: "seg_A1_elev1", wheelchairAccessible: true },
            { from: "elev_1", to: "junction_A1", distance: 8, via: "hallway", segmentId: "seg_elev1_A1", wheelchairAccessible: true },
            { from: "elev_1", to: "elev_2", distance: 10, via: "elevator", segmentId: "seg_elev_1_2", wheelchairAccessible: true },
            { from: "elev_2", to: "elev_1", distance: 10, via: "elevator", segmentId: "seg_elev_2_1", wheelchairAccessible: true },
            { from: "elev_2", to: "junction_B2", distance: 12, via: "hallway", segmentId: "seg_elev2_B2", wheelchairAccessible: true },
            { from: "junction_B2", to: "elev_2", distance: 12, via: "hallway", segmentId: "seg_B2_elev2", wheelchairAccessible: true }
        ],
        roomToNode: {
            "104": "104",
            "101": "101",
            "210": "210",
            "202": "202"
        },
        floorImages: {
            1: '/floor1.png',
            2: '/floor2.png'
        }
    };
    sanitizeGraphStructure();
    updateStats();
    drawMap();
    alert('Sample graph loaded');
}

// ============================================================================
// AR NAVIGATION
// ============================================================================

function initARNavigation() {
    document.getElementById('start-nav').addEventListener('click', startNavigation);
    document.getElementById('stop-nav').addEventListener('click', stopNavigation);
    const manualButton = document.getElementById('set-manual-room');
    if (manualButton) {
        manualButton.addEventListener('click', handleManualRoomSelection);
    }
    const manualNextButton = document.getElementById('manual-next-step');
    if (manualNextButton) {
        manualNextButton.addEventListener('click', handleManualNextStep);
    }
    initMiniMap();
    updateManualNextButtonState();
}

function populateDestinations() {
    const destinationSelect = document.getElementById('destination');
    const manualSelect = document.getElementById('manual-room-select');
    const rooms = Object.keys(graph.roomToNode).sort();

    if (destinationSelect) {
        destinationSelect.innerHTML = '<option value="">-- Select room --</option>';
        rooms.forEach(room => {
            const option = document.createElement('option');
            option.value = room;
            option.textContent = `Room ${room}`;
            destinationSelect.appendChild(option);
        });
    }

    if (manualSelect) {
        manualSelect.innerHTML = '<option value="">-- Select room --</option>';
        rooms.forEach(room => {
            const option = document.createElement('option');
            option.value = room;
            option.textContent = `Room ${room}`;
            manualSelect.appendChild(option);
        });
    }
}

function initARMarkers() {
    console.log('Room number detection system initialized');
    console.log('Using OpenCV digit recognition for room markers');

    videoElement = document.getElementById('camera-feed');
    if (!videoElement) {
        console.warn('Camera video element not found');
        return;
    }

    startCameraFeed();
}

async function startCameraFeed() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert('Camera access not supported in this browser. Please try Chrome or a modern mobile browser.');
        return;
    }

    try {
        if (videoStream) {
            console.log('Camera stream already active');
            if (videoElement.readyState >= 2) {
                startRoomNumberDetection();
            } else {
                videoElement.addEventListener('loadeddata', () => {
                    console.log('Camera feed ready for digit recognition');
                    startRoomNumberDetection();
                }, { once: true });
            }
            return;
        }

        videoStream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: { ideal: 'environment' }
            },
            audio: false
        });

        videoElement.srcObject = videoStream;
        await videoElement.play().catch(() => {});

        if (videoElement.readyState >= 2) {
                startRoomNumberDetection();
        } else {
            videoElement.addEventListener('loadeddata', () => {
                    console.log('Camera feed ready for digit recognition');
                startRoomNumberDetection();
            }, { once: true });
        }
    } catch (error) {
        console.error('Unable to start camera feed:', error);
        alert('Unable to access camera. Please allow camera permissions and refresh the page.');
    }
}

let detectionCanvas = null;
let detectionCtx = null;
let detectionInterval = null;
let lastDetectedRoom = null;
let highlightCanvas = null;
let highlightCtx = null;
let videoElement = null;
let videoStream = null;
let cvReadyPromise = null;
let digitTemplates = null;
let visionFrameInFlight = false;
let detectionDebugCanvas = null;
let detectionDebugCtx = null;
let detectedDigitsElement = null;
let detectionHistory = [];
const DETECTION_HISTORY_SIZE = 6;
const DETECTION_STABILITY_COUNT = 3;

async function ensureOpenCvReady() {
    if (typeof window === 'undefined' || !window.cv) {
        console.warn('OpenCV.js not loaded on the page');
        return false;
    }

    if (window.cv && window.cv.Mat) {
        return true;
    }

    if (!cvReadyPromise) {
        cvReadyPromise = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('OpenCV initialization timeout')), 10000);
            window.cv.onRuntimeInitialized = () => {
                clearTimeout(timeout);
                resolve(true);
            };
        }).catch(error => {
            console.warn('Failed to initialize OpenCV:', error);
            return false;
        });
    }

    return cvReadyPromise;
}

function buildDigitTemplates() {
    if (digitTemplates) {
        return digitTemplates;
    }

    digitTemplates = {};
    for (let digit = 0; digit <= 9; digit += 1) {
        const mat = new window.cv.Mat.zeros(60, 40, window.cv.CV_8UC1);
        window.cv.putText(mat, digit.toString(), new window.cv.Point(5, 50), window.cv.FONT_HERSHEY_SIMPLEX, 1.6, new window.cv.Scalar(255), 3);
        digitTemplates[digit.toString()] = mat;
    }

    return digitTemplates;
}

function scoreDigitMatch(candidateMat, templateMat) {
    const resized = new window.cv.Mat();
    window.cv.resize(candidateMat, resized, templateMat.size(), 0, 0, window.cv.INTER_AREA);

    const diff = new window.cv.Mat();
    window.cv.absdiff(resized, templateMat, diff);
    const mean = window.cv.mean(diff)[0];

    resized.delete();
    diff.delete();

    return mean;
}

function recognizeDigit(candidateMat) {
    const templates = buildDigitTemplates();
    let bestDigit = null;
    let bestScore = Number.POSITIVE_INFINITY;

    Object.entries(templates).forEach(([digit, templateMat]) => {
        const score = scoreDigitMatch(candidateMat, templateMat);
        if (score < bestScore) {
            bestScore = score;
            bestDigit = digit;
        }
    });

    return bestScore < 80 ? bestDigit : null;
}

async function detectRoomNumberFromImageData(imageData, debugCanvas) {
    const ready = await ensureOpenCvReady();
    if (!ready) {
        return null;
    }

    const src = window.cv.matFromImageData(imageData);
    const gray = new window.cv.Mat();
    const normalized = new window.cv.Mat();
    const blur = new window.cv.Mat();
    const thresh = new window.cv.Mat();
    const kernel = window.cv.getStructuringElement(window.cv.MORPH_RECT, new window.cv.Size(3, 3));
    const contours = new window.cv.MatVector();
    const hierarchy = new window.cv.Mat();
    let bestSequence = null;

    try {
        window.cv.cvtColor(src, gray, window.cv.COLOR_RGBA2GRAY);
        window.cv.normalize(gray, normalized, 0, 255, window.cv.NORM_MINMAX);
        window.cv.GaussianBlur(normalized, blur, new window.cv.Size(5, 5), 0);
        window.cv.adaptiveThreshold(blur, thresh, 255, window.cv.ADAPTIVE_THRESH_GAUSSIAN_C, window.cv.THRESH_BINARY_INV, 15, 2);
        window.cv.morphologyEx(thresh, thresh, window.cv.MORPH_CLOSE, kernel);

        if (debugCanvas) {
            debugCanvas.width = thresh.cols;
            debugCanvas.height = thresh.rows;
            window.cv.imshow(debugCanvas, thresh);
        }

        const contourInput = thresh.clone();
        window.cv.findContours(contourInput, contours, hierarchy, window.cv.RETR_EXTERNAL, window.cv.CHAIN_APPROX_SIMPLE);
        contourInput.delete();

        const boxes = [];
        for (let i = 0; i < contours.size(); i += 1) {
            const contour = contours.get(i);
            const rect = window.cv.boundingRect(contour);
            contour.delete();

            if (rect.height < 25 || rect.height > 300) continue;
            if (rect.width < 10 || rect.width > 200) continue;
            const aspect = rect.width / rect.height;
            if (aspect < 0.2 || aspect > 1.2) continue;
            boxes.push(rect);
        }

        boxes.sort((a, b) => a.x - b.x);

        const recognizedBoxes = [];
        boxes.forEach(rect => {
            const roiRect = new window.cv.Rect(rect.x, rect.y, rect.width, rect.height);
            const digitRoi = thresh.roi(roiRect);
            const recognized = recognizeDigit(digitRoi);
            digitRoi.delete();

            if (recognized !== null) {
                recognizedBoxes.push({ rect: { ...rect }, digit: recognized });
            }
        });

        if (recognizedBoxes.length) {
            // Cluster digits that share roughly the same baseline
            const sequences = [];
            recognizedBoxes.forEach(box => {
                const centerY = box.rect.y + box.rect.height / 2;
                let sequence = sequences.find(seq => Math.abs(seq.centerY - centerY) < 25);
                if (!sequence) {
                    sequence = {
                        centerY,
                        digits: '',
                        rect: { ...box.rect },
                        boxes: []
                    };
                    sequences.push(sequence);
                }
                sequence.boxes.push(box);
            });

            sequences.forEach(seq => {
                seq.boxes.sort((a, b) => a.rect.x - b.rect.x);
                seq.digits = seq.boxes.map(b => b.digit).join('');
                const minX = Math.min(...seq.boxes.map(b => b.rect.x));
                const minY = Math.min(...seq.boxes.map(b => b.rect.y));
                const maxX = Math.max(...seq.boxes.map(b => b.rect.x + b.rect.width));
                const maxY = Math.max(...seq.boxes.map(b => b.rect.y + b.rect.height));
                seq.rect = {
                    x: minX,
                    y: minY,
                    width: Math.max(1, maxX - minX),
                    height: Math.max(1, maxY - minY)
                };
            });

            const scoreSequence = seq => {
                if (seq.digits.length === 4) return 100;
                if (seq.digits.length === 3) return 75;
                if (seq.digits.length === 2) return 25;
                return seq.digits.length * 5;
            };

            sequences.sort((a, b) => scoreSequence(b) - scoreSequence(a));
            bestSequence = sequences[0];
        }
    } finally {
        src.delete();
        gray.delete();
        normalized.delete();
        blur.delete();
        thresh.delete();
        kernel.delete();
        contours.delete();
        hierarchy.delete();
    }

    return bestSequence && bestSequence.digits
        ? { digits: bestSequence.digits, rect: bestSequence.rect }
        : { digits: null, rect: null };
}

function findKnownRoomFromDigits(digitString) {
    if (!digitString) {
        return null;
    }

    const digitsOnly = digitString.replace(/[^0-9]/g, '');
    if (!digitsOnly) {
        return null;
    }

    if (graph.roomToNode[digitsOnly]) {
        return digitsOnly;
    }

    for (let len = 4; len >= 3; len -= 1) {
        for (let i = 0; i <= digitsOnly.length - len; i += 1) {
            const candidate = digitsOnly.slice(i, i + len);
            if (graph.roomToNode[candidate]) {
                return candidate;
            }
        }
    }

    return null;
}

function getStableRoomDetection(roomId) {
    if (!roomId) {
        detectionHistory = [];
        return null;
    }

    detectionHistory.push(roomId);
    if (detectionHistory.length > DETECTION_HISTORY_SIZE) {
        detectionHistory.shift();
    }

    const occurrences = detectionHistory.filter(id => id === roomId).length;
    if (occurrences >= DETECTION_STABILITY_COUNT) {
        detectionHistory = [];
        return roomId;
    }

    return null;
}

async function startRoomNumberDetection() {
    if (!videoElement) {
        videoElement = document.getElementById('camera-feed');
    }

    if (!videoElement) {
        console.warn('Camera video element missing, cannot start scanning');
        return;
    }

    if (videoElement.readyState < 2) {
        console.log('Waiting for camera feed to become ready...');
        setTimeout(startRoomNumberDetection, 500);
        return;
    }

    if (!detectionCanvas) {
        detectionCanvas = document.createElement('canvas');
        detectionCtx = detectionCanvas.getContext('2d', { willReadFrequently: true });
    }

    const fallbackWidth = 640;
    const fallbackHeight = 480;
    const canvasWidth = Math.max(videoElement.videoWidth, videoElement.clientWidth, fallbackWidth);
    const canvasHeight = Math.max(videoElement.videoHeight, videoElement.clientHeight, fallbackHeight);
    detectionCanvas.width = canvasWidth;
    detectionCanvas.height = canvasHeight;

    highlightCanvas = document.getElementById('room-highlight-canvas');
    if (highlightCanvas) {
        highlightCanvas.width = canvasWidth;
        highlightCanvas.height = canvasHeight;
        highlightCtx = highlightCanvas.getContext('2d');
        highlightCanvas.style.display = 'block';
    }

    detectionDebugCanvas = document.getElementById('room-detection-preview');
    detectedDigitsElement = document.getElementById('detected-digits');
    if (detectionDebugCanvas) {
        detectionDebugCtx = detectionDebugCanvas.getContext('2d');
    }

    const openCvReady = await ensureOpenCvReady();
    if (!openCvReady) {
        updateInstruction('Camera scanning unavailable. Waiting for OpenCV to load...');
        setTimeout(startRoomNumberDetection, 2000);
        return;
    }

    if (detectionInterval) clearInterval(detectionInterval);

    detectionInterval = setInterval(async () => {
        if (visionFrameInFlight) {
            return;
        }

        try {
            visionFrameInFlight = true;
            detectionCtx.drawImage(videoElement, 0, 0, detectionCanvas.width, detectionCanvas.height);

            const frameData = detectionCtx.getImageData(0, 0, detectionCanvas.width, detectionCanvas.height);
            const detectionResult = await detectRoomNumberFromImageData(frameData, detectionDebugCanvas);
            const digitString = detectionResult?.digits || null;
            if (detectedDigitsElement) {
                detectedDigitsElement.textContent = digitString || '--';
            }
            const detectedRoom = findKnownRoomFromDigits(digitString);
            const stableRoom = getStableRoomDetection(detectedRoom);

            if (detectedRoom) {
                if (stableRoom && stableRoom !== lastDetectedRoom) {
                    lastDetectedRoom = stableRoom;
                    onRoomNumberDetected(stableRoom);
                }

                if (highlightCtx) {
                    highlightCtx.clearRect(0, 0, highlightCanvas.width, highlightCanvas.height);
                    highlightCtx.strokeStyle = '#00FF00';
                    highlightCtx.lineWidth = 3;
                    highlightCtx.shadowColor = '#000000';
                    highlightCtx.shadowBlur = 10;
                    const rect = detectionResult?.rect;
                    const highlightX = rect ? rect.x : 0;
                    const highlightY = rect ? rect.y : 0;
                    const highlightW = rect ? rect.width : highlightCanvas.width;
                    const highlightH = rect ? rect.height : highlightCanvas.height;
                    highlightCtx.strokeRect(highlightX, highlightY, highlightW, highlightH);
                    highlightCtx.fillStyle = '#00FF00';
                    highlightCtx.font = 'bold 24px Arial';
                    highlightCtx.shadowColor = '#000000';
                    highlightCtx.shadowBlur = 8;
                    const labelRoom = stableRoom || detectedRoom;
                    highlightCtx.fillText('📷 Room: ' + labelRoom, highlightX + 10, Math.max(30, highlightY - 10));
                }
            } else {
                detectionHistory = [];
                if (highlightCtx) {
                    highlightCtx.clearRect(0, 0, highlightCanvas.width, highlightCanvas.height);
                }
                lastDetectedRoom = null;
            }
        } catch (error) {
            console.warn('Vision frame skipped:', error);
        } finally {
            visionFrameInFlight = false;
        }
    }, 2000);
}

function onRoomNumberDetected(roomNumber) {
    console.log('📍 Room number detected:', roomNumber);
    
    // Find the node with this room number
    const matchingNode = Object.values(graph.nodes).find(
        node => node.roomNumber === roomNumber
    );
    
    if (matchingNode) {
        console.log('Found room in graph:', matchingNode);
        onMarkerFound(matchingNode.id);
    } else {
        console.log('Room', roomNumber, 'not in graph');
    }
}

async function startNavigation() {
    const room = document.getElementById('destination').value;
    if (!room) {
        alert('Select a destination');
        return;
    }

    const manualSelect = document.getElementById('manual-room-select');
    const manualRoom = manualSelect ? manualSelect.value : '';
    if (!manualRoom) {
        alert('Select your current room before starting navigation.');
        return;
    }
    
    navState.destinationRoom = room;
    navState.options.noStairs = document.getElementById('no-stairs').checked;
    navState.options.wheelchairOnly = document.getElementById('wheelchair').checked;
    navState.options.avoidCrowds = document.getElementById('avoid-crowds').checked;
    
    // Get crowd data
    if (navState.options.avoidCrowds) {
        navState.crowdData = await FirebaseService.getCrowdData();
        // displayCrowdStatistics();
    }
    
    navState.active = true;
    navState.manualMode = false;
    navState.path = [];
    navState.pathIndex = 0;
    navState.lastVector = null;
    document.getElementById('start-nav').style.display = 'none';
    document.getElementById('stop-nav').style.display = 'block';
    document.getElementById('nav-status').textContent = 'Active';
    
    updateManualNextButtonState();
    updateInstruction('Navigation started. Use Set Current Room and Next Step to move through the route.');
    speak('Navigation started. Use the manual location selector to stay on course.');
    handleManualRoomSelection();
    queueMiniMapRender();
}


function stopNavigation() {
    navState.active = false;
    navState.path = [];
    navState.currentNode = null;
    navState.pathIndex = 0;
    navState.manualMode = false;
    navState.lastVector = null;
    const startButton = document.getElementById('start-nav');
    const stopButton = document.getElementById('stop-nav');
    if (startButton) {
        startButton.style.display = 'block';
    }
    if (stopButton) {
        stopButton.style.display = 'none';
    }
    const navStatus = document.getElementById('nav-status');
    if (navStatus) {
        navStatus.textContent = 'Inactive';
    }
    const markerCount = document.getElementById('marker-count');
    if (markerCount) {
        markerCount.textContent = '0';
        markerCount.style.background = '#ecf0f1';
        markerCount.style.color = '#2c3e50';
    }
    updateInstruction('Navigation stopped');
    updateManualNextButtonState();
    queueMiniMapRender();
}

function handleManualRoomSelection() {
    const manualSelect = document.getElementById('manual-room-select');
    if (!manualSelect) {
        return;
    }

    if (!navState.active) {
        alert('Start navigation before setting a manual location.');
        return;
    }

    const room = manualSelect.value;
    if (!room) {
        alert('Select a room to set your current location.');
        return;
    }

    const nodeId = graph.roomToNode[room];
    if (!nodeId) {
        alert('Selected room is not part of the current map.');
        return;
    }

    lastDetectedRoom = room;
    updateInstruction(`Using manual location: Room ${room}`);
    onMarkerFound(nodeId, { manual: true });
}

function handleManualNextStep() {
    if (!navState.active) {
        alert('Start navigation before stepping manually.');
        return;
    }

    if (!navState.manualMode) {
        alert('Manual mode is not active. Set your current room first.');
        return;
    }

    if (!Array.isArray(navState.path) || navState.path.length < 2) {
        alert('Set your current location to generate a route.');
        return;
    }

    if (navState.pathIndex >= navState.path.length - 1) {
        updateInstruction('You are already at the destination.');
        updateManualNextButtonState();
        return;
    }

    navState.pathIndex += 1;
    const currentNodeId = navState.path[navState.pathIndex];
    const destinationNodeId = graph.roomToNode[navState.destinationRoom];

    navState.currentNode = currentNodeId;

    const node = graph.nodes[currentNodeId];
    const locationText = node && node.roomNumber ? `Room ${node.roomNumber}` : currentNodeId;
    const locationLabel = document.getElementById('current-location');
    if (locationLabel) {
        locationLabel.textContent = locationText;
    }

    const markerCount = document.getElementById('marker-count');
    if (markerCount) {
        markerCount.textContent = '✓ Manual';
    }

    if (currentNodeId === destinationNodeId) {
        updateManualNextButtonState();
        arrived(currentNodeId);
        queueMiniMapRender();
        return;
    }

    if (navState.pathIndex < navState.path.length - 1) {
        const nextNodeId = navState.path[navState.pathIndex + 1];
        showArrow(currentNodeId);
        const instruction = getInstruction(currentNodeId, nextNodeId);
        updateInstruction(instruction);
        speak(instruction);

        const edge = graph.edges.find(e => e.from === currentNodeId && e.to === nextNodeId);
        if (edge) {
            FirebaseService.sendSegmentPing(edge.segmentId);
        }
    }
    updateManualNextButtonState();
    queueMiniMapRender();
}

async function onMarkerFound(nodeId, options = {}) {
    console.log('✅ Room/Location detected:', nodeId);
    const { manual = false } = options;
    navState.manualMode = manual;
    navState.currentNode = nodeId;
    navState.path = [];
    navState.pathIndex = 0;
    navState.lastVector = null;
    updateManualNextButtonState();

    const node = graph.nodes[nodeId];
    const locationText = node?.roomNumber
        ? `Room ${node.roomNumber}`
        : formatFriendlyId(nodeId, 'Current location');

    document.getElementById('current-location').textContent = locationText;
    document.getElementById('marker-count').textContent = '✓ Detected';

    const markerCount = document.getElementById('marker-count');
    markerCount.style.background = '#4CAF50';
    markerCount.style.color = 'white';
    setTimeout(() => {
        markerCount.style.background = '#ecf0f1';
        markerCount.style.color = '#2c3e50';
    }, 1000);

    if (!navState.active) {
        queueMiniMapRender();
        return;
    }

    const destinationNodeId = graph.roomToNode[navState.destinationRoom];
    if (!destinationNodeId) {
        updateInstruction('Destination not found');
        updateManualNextButtonState();
        queueMiniMapRender();
        return;
    }

    if (nodeId === destinationNodeId) {
        arrived(nodeId);
        queueMiniMapRender();
        return;
    }

    if (navState.options.avoidCrowds) {
        navState.crowdData = await FirebaseService.getCrowdData();
    }

    const path = dijkstra(nodeId, destinationNodeId, navState.options, navState.crowdData);

    if (!path || path.length === 0) {
        updateInstruction('No route found');
        speak('No accessible route found');
        updateManualNextButtonState();
        queueMiniMapRender();
        return;
    }

    navState.path = path;
    navState.pathIndex = 0;
    updateManualNextButtonState();

    if (path.length > 1) {
        const nextNode = path[1];
        showArrow(nodeId);

        const instruction = getInstruction(nodeId, nextNode);
        updateInstruction(instruction);
        speak(instruction);

        const edge = graph.edges.find(e => e.from === nodeId && e.to === nextNode);
        if (edge) {
            FirebaseService.sendSegmentPing(edge.segmentId);
        }
    }

    queueMiniMapRender();
}

function arrived(nodeId) {
    const node = graph.nodes[nodeId];
    const roomNumber = node?.roomNumber || navState.destinationRoom;

    if (roomNumber) {
        showLabel(nodeId, `Room ${roomNumber}`);
    } else {
        showLabel(nodeId, 'Destination');
    }
    hideArrow(nodeId);

    const message = roomNumber ? `You reached it. This is Room ${roomNumber}.` : 'You reached it.';
    updateInstruction(message);
    speak(message);

    setTimeout(() => stopNavigation(), 2500);
}

function showArrow(nodeId) {
    const arrow = document.getElementById(`arrow_${nodeId}`);
    if (arrow) arrow.setAttribute('visible', 'true');
}

function hideArrow(nodeId) {
    const arrow = document.getElementById(`arrow_${nodeId}`);
    if (arrow) arrow.setAttribute('visible', 'false');
}

function showLabel(nodeId, text) {
    const label = document.getElementById(`label_${nodeId}`);
    if (label) {
        label.setAttribute('value', text);
        label.setAttribute('visible', 'true');
    }
}

function hideLabel(nodeId) {
    const label = document.getElementById(`label_${nodeId}`);
    if (label) label.setAttribute('visible', 'false');
}

function getEdgeBetween(fromId, toId) {
    if (!fromId || !toId) return null;
    return graph.edges.find(edge => edge.from === fromId && edge.to === toId) || null;
}

const STRAIGHT_ANGLE_LIMIT = 15;

function findStraightHallwaySegmentEnd(startIndex) {
    const path = Array.isArray(navState.path) ? navState.path : null;
    if (!path || startIndex < 0 || startIndex >= path.length - 1) {
        return startIndex + 1;
    }

    const baseFromId = path[startIndex];
    const firstToId = path[startIndex + 1];
    const baseEdge = getEdgeBetween(baseFromId, firstToId);
    if (!baseEdge || baseEdge.via !== 'hallway') {
        return startIndex + 1;
    }

    const baseFromNode = graph.nodes[baseFromId];
    const firstToNode = graph.nodes[firstToId];
    if (!baseFromNode || !firstToNode) {
        return startIndex + 1;
    }

    const baseVector = getDirectionVector(baseFromNode, firstToNode);
    if (!baseVector) {
        return startIndex + 1;
    }

    let endIndex = startIndex + 1;
    const baseFloor = baseFromNode.floor;

    for (let i = startIndex + 1; i < path.length - 1; i += 1) {
        const currentId = path[i];
        const nextId = path[i + 1];
        const currentNode = graph.nodes[currentId];
        const nextNode = graph.nodes[nextId];
        if (!currentNode || !nextNode) break;
        if (currentNode.floor !== baseFloor || nextNode.floor !== baseFloor) break;

        const linkEdge = getEdgeBetween(currentId, nextId);
        if (!linkEdge || linkEdge.via !== 'hallway') break;

        const segmentVector = getDirectionVector(currentNode, nextNode);
        if (!segmentVector) break;

        const dot = baseVector.dx * segmentVector.dx + baseVector.dy * segmentVector.dy;
        const cross = baseVector.dx * segmentVector.dy - baseVector.dy * segmentVector.dx;
        const angle = Math.abs(Math.atan2(cross, dot) * (180 / Math.PI));
        if (angle > STRAIGHT_ANGLE_LIMIT) break;

        endIndex = i + 1;
    }

    return endIndex;
}

function formatFriendlyId(rawId, fallbackText = '') {
    if (typeof rawId !== 'string') {
        return fallbackText;
    }
    const cleaned = rawId
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleaned) {
        return fallbackText;
    }
    return cleaned
        .split(' ')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

function findNearestRoomNode(node) {
    if (!node) return null;
    let closestRoom = null;
    let closestDistance = Infinity;
    Object.values(graph.nodes).forEach(candidate => {
        if (!candidate || candidate.type !== 'room') return;
        if (!Number.isFinite(candidate.x) || !Number.isFinite(candidate.y)) return;
        const distance = Math.hypot(candidate.x - node.x, candidate.y - node.y);
        if (distance < closestDistance) {
            closestDistance = distance;
            closestRoom = candidate;
        }
    });
    return closestRoom;
}

function getRoomReference(node, fallbackId) {
    if (!node) return fallbackId;
    if (node.portalFor) {
        return `Room ${node.portalFor}`;
    }
    if (node.type === 'room') {
        return `Room ${node.roomNumber || node.id}`;
    }
    const nearestRoom = findNearestRoomNode(node);
    if (nearestRoom) {
        return `Room ${nearestRoom.roomNumber || nearestRoom.id}`;
    }
    const safeFallback = formatFriendlyId(fallbackId || node.id || 'this spot', 'this spot');
    return safeFallback;
}

function estimateSegmentDistance(edge, fromNode, toNode) {
    if (edge && Number.isFinite(edge.distance) && edge.distance > 0) {
        return edge.distance;
    }
    if (
        fromNode && toNode &&
        Number.isFinite(fromNode.x) && Number.isFinite(fromNode.y) &&
        Number.isFinite(toNode.x) && Number.isFinite(toNode.y)
    ) {
        const dx = toNode.x - fromNode.x;
        const dy = toNode.y - fromNode.y;
        const fallbackDistance = Math.hypot(dx, dy);
        return fallbackDistance > 0 ? fallbackDistance : null;
    }
    return null;
}

function estimatePathDistanceRange(path, startIndex, endIndex) {
    if (!Array.isArray(path)) return null;
    let total = 0;
    for (let i = startIndex; i < endIndex; i += 1) {
        const fromId = path[i];
        const toId = path[i + 1];
        if (!fromId || !toId) continue;
        const segmentEdge = getEdgeBetween(fromId, toId);
        const fromNode = graph.nodes[fromId];
        const toNode = graph.nodes[toId];
        const segmentDistance = estimateSegmentDistance(segmentEdge, fromNode, toNode);
        if (Number.isFinite(segmentDistance)) {
            total += segmentDistance;
        }
    }
    return total > 0 ? total : null;
}

function formatDistanceText(distanceValue) {
    if (!Number.isFinite(distanceValue) || distanceValue <= 0) {
        return '';
    }
    const rounded = Math.max(5, Math.round(distanceValue));
    return `about ${rounded} feet`;
}

function getInstruction(fromId, toId) {
    const edge = getEdgeBetween(fromId, toId);
    const fromNode = graph.nodes[fromId];
    const toNode = graph.nodes[toId];
    
    if (!edge || !toNode) return 'Continue forward';
    
    const movementVector = getDirectionVector(fromNode, toNode);
    const originalLastVector = navState.lastVector;
    const hasHeadingReference = Boolean(navState.lastVector);
    const relativeDirection = describeTurn(movementVector);
    const turnDirective = (hasHeadingReference && (relativeDirection === 'turn left' || relativeDirection === 'turn right'))
        ? relativeDirection
        : '';
    let instruction = '';

    const path = Array.isArray(navState.path) ? navState.path : null;
    let pathIndex = -1;
    if (path) {
        if (Number.isInteger(navState.pathIndex) && path[navState.pathIndex] === fromId) {
            pathIndex = navState.pathIndex;
        } else {
            pathIndex = path.indexOf(fromId);
        }
    }

    let straightEndIndex = -1;
    if (path && pathIndex >= 0) {
        straightEndIndex = findStraightHallwaySegmentEnd(pathIndex);
    }

    const extendedStraight = Boolean(
        edge && edge.via === 'hallway' &&
        path && pathIndex >= 0 &&
        straightEndIndex > pathIndex + 1
    );

    const straightDestinationId = extendedStraight ? path[straightEndIndex] : toId;
    const straightDestinationNode = graph.nodes[straightDestinationId] || toNode;
    const straightDistanceValue = extendedStraight && path && pathIndex >= 0
        ? estimatePathDistanceRange(path, pathIndex, straightEndIndex)
        : null;

    const describeNode = (node, fallback) => {
        const friendlyFallback = formatFriendlyId(fallback || (node && node.id) || 'this spot', 'this spot');
        if (!node) return friendlyFallback;
        if (node.portalFor) return `outside Room ${node.portalFor}`;
        if (node.type === 'room') return `Room ${node.roomNumber || node.id}`;
        return getRoomReference(node, friendlyFallback);
    };

    const movementVerb = () => {
        if (edge.via === 'stairs') return 'take the stairs';
        if (edge.via === 'elevator') return 'take the elevator';
        if (edge.via === 'door') return 'step through the door';
        return 'walk down the hallway';
    };
    const legDistanceValue = estimateSegmentDistance(edge, fromNode, toNode);
    const legDistanceText = formatDistanceText(legDistanceValue);
    const movementWithDistance = () => {
        const verb = movementVerb();
        return legDistanceText ? `${verb} for ${legDistanceText}` : verb;
    };

    const destinationText = (node, fallbackId) => {
        const friendlyFallback = formatFriendlyId(fallbackId || (node && node.id) || 'this spot', 'this spot');
        if (!node) return friendlyFallback;
        if (node.type === 'room') {
            return `Room ${node.roomNumber || node.id}`;
        }
        if (node.portalFor) {
            return `outside Room ${node.portalFor}`;
        }
        return getRoomReference(node, friendlyFallback);
    };

    const buildStraightInstruction = () => {
        const startText = describeNode(fromNode, fromId);
        const destText = destinationText(straightDestinationNode, straightDestinationId);
        const directive = navState.lastVector ? 'keep straight' : 'head straight';
        const fallbackDistance = estimateSegmentDistance(null, fromNode, straightDestinationNode);
        const distanceText = formatDistanceText(straightDistanceValue || fallbackDistance);
        const distanceClause = distanceText ? ` for ${distanceText}` : '';
        return `From ${startText}, ${directive} down the hallway${distanceClause} until ${destText}.`;
    };

    instruction = `From ${describeNode(fromNode, fromId)}, `;

    if (extendedStraight) {
        instruction = buildStraightInstruction();
    } else if (turnDirective) {
        const destination = destinationText(toNode, toId);
        if (navState.lastVector) {
            instruction += `${turnDirective} and ${movementWithDistance()} to ${destination}`;
        } else {
            instruction += `${turnDirective}, then ${movementWithDistance()} to ${destination}`;
        }
    } else {
        instruction += `${movementWithDistance()} to ${destinationText(toNode, toId)}`;
    }

    if (movementVector) {
        navState.lastVector = movementVector;
    } else {
        navState.lastVector = originalLastVector;
    }

    return instruction;
}

function updateInstruction(text) {
    document.getElementById('instruction-box').textContent = text;
}

function speak(text) {
    if (!window.speechSynthesis) return;
    
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.9;
    window.speechSynthesis.speak(utterance);
}

// ============================================================================
// DIJKSTRA'S ALGORITHM WITH ACCESSIBILITY & CROWD FILTERING
// ============================================================================

function dijkstra(startId, endId, options, crowdData) {
    const distances = {};
    const previous = {};
    const unvisited = new Set();
    
    Object.keys(graph.nodes).forEach(id => {
        distances[id] = Infinity;
        previous[id] = null;
        unvisited.add(id);
    });
    
    distances[startId] = 0;
    
    while (unvisited.size > 0) {
        let current = null;
        let minDist = Infinity;
        
        unvisited.forEach(id => {
            if (distances[id] < minDist) {
                minDist = distances[id];
                current = id;
            }
        });
        
        if (!current || distances[current] === Infinity) break;
        if (current === endId) break;
        
        unvisited.delete(current);
        
        const edges = graph.edges.filter(e => e.from === current);
        
        edges.forEach(edge => {
            if (!unvisited.has(edge.to)) return;
            
            const cost = edgeCost(edge, options, crowdData);
            if (cost === Infinity) return;
            
            const alt = distances[current] + cost;
            if (alt < distances[edge.to]) {
                distances[edge.to] = alt;
                previous[edge.to] = current;
            }
        });
    }
    
    if (!previous[endId] && startId !== endId) return null;
    
    const path = [];
    let curr = endId;
    while (curr) {
        path.unshift(curr);
        curr = previous[curr];
    }
    
    return path;
}

function edgeCost(edge, options, crowdData) {
    let cost = edge.distance || 10;
    
    // No stairs filter
    if (options.noStairs && edge.via === 'stairs') {
        return Infinity;
    }
    
    // Wheelchair only filter
    if (options.wheelchairOnly) {
        if (edge.via === 'stairs' || !edge.wheelchairAccessible) {
            return Infinity;
        }
    }
    
    // Crowd penalty
    if (options.avoidCrowds && crowdData) {
        const density = crowdData[edge.segmentId] || 0;
        const CROWD_WEIGHT = 5;
        cost += density * CROWD_WEIGHT;
    }
    
    return cost;
}

// ============================================================================
// UTILITY
// ============================================================================

console.log('CampusNav AR script loaded');

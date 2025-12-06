import { useEffect } from 'react';
import './App.css';
import { initCampusNavApp } from './campusNav';

function App() {
  useEffect(() => {
    if (typeof window !== 'undefined' && !window.__campusNavInitialized) {
      initCampusNavApp();
      window.__campusNavInitialized = true;
    }
  }, []);

  return (
    <div id="app-shell">
      <div id="mode-tabs">
        <button className="mode-tab active" data-mode="map-builder">🗺️ Map Builder</button>
        <button className="mode-tab" data-mode="ar-nav">📱 AR Navigation</button>
      </div>

      <div id="map-builder-mode" className="active">
        <div id="map-controls">
          <div className="control-section">
            <h3>Floor Selection</h3>
            <select id="floor-select">
              <option value="1">Floor 1</option>
              <option value="2">Floor 2</option>
            </select>
            <button className="btn btn-secondary" id="upload-floorplan">Upload Image</button>
            <input type="file" id="floorplan-upload" accept="image/*" style={{ display: 'none' }} />
          </div>

          <div className="control-section">
            <h3>Mode</h3>
            <button className="btn btn-primary" id="add-node-mode">Add Nodes</button>
            <button className="btn btn-secondary" id="add-edge-mode">Add Edges</button>
            <button className="btn btn-secondary" id="delete-mode">Delete</button>
            <div id="mode-status" style={{ marginTop: '10px', fontSize: '12px', color: '#27ae60' }}>
              Click map to add nodes
            </div>
          </div>

          <div className="control-section">
            <h3>Stats</h3>
            <div style={{ fontSize: '13px' }}>
              Nodes: <strong id="node-count">0</strong>
              <br />
              Edges: <strong id="edge-count">0</strong>
            </div>
          </div>

          <div className="control-section">
            <h3>Debug Info</h3>
            <div style={{ fontSize: '11px', color: '#555' }}>
              <div>
                Image: <span id="debug-image-status">Not loaded</span>
              </div>
              <div>
                Canvas: <span id="debug-canvas-status">Not initialized</span>
              </div>
            </div>
            <button className="btn btn-secondary" id="debug-reload" style={{ marginTop: '10px', fontSize: '12px' }}>
              🔄 Reload Image
            </button>
          </div>

          <div className="control-section">
            <h3>Data</h3>
            <button className="btn btn-success" id="export-graph">Export JSON</button>
            <button className="btn btn-primary" id="import-graph">Import JSON</button>
            <input type="file" id="graph-upload" accept=".json" style={{ display: 'none' }} />
            <button className="btn btn-secondary" id="load-sample">Load Sample</button>
          </div>
        </div>

        <div id="map-canvas-container">
          <canvas id="map-canvas" width="1200" height="900"></canvas>
        </div>
      </div>

      <div id="ar-nav-mode">
        <div id="ar-controls">
          <h2 style={{ margin: '0 0 10px 0', fontSize: '18px' }}>🗺️ CampusNav AR</h2>

          <label>Destination:</label>
          <select id="destination">
            <option value="">-- Select room --</option>
          </select>

          <label>Options:</label>
          <div className="checkbox-group">
            <input type="checkbox" id="no-stairs" />
            <label htmlFor="no-stairs">No stairs</label>
          </div>
          <div className="checkbox-group">
            <input type="checkbox" id="wheelchair" />
            <label htmlFor="wheelchair">Wheelchair only</label>
          </div>
          <div className="checkbox-group">
            <input type="checkbox" id="avoid-crowds" />
            <label htmlFor="avoid-crowds">Avoid crowds</label>
          </div>

          <button className="btn btn-success" id="start-nav">Start Navigation</button>
          <button className="btn btn-danger" id="stop-nav" style={{ display: 'none' }}>
            Stop
          </button>

          <label>Manual Location:</label>
          <select id="manual-room-select">
            <option value="">-- Select room --</option>
          </select>
          <button className="btn btn-secondary" id="set-manual-room">Set Current Room</button>
          <button className="btn btn-secondary" id="manual-next-step" disabled>
            Next Step
          </button>
          <p className="helper-text">Enter the room you are currently standing in and keep it updated as you move.</p>
          <div id="manual-entry-info">
            <strong>Camera-free mode:</strong> Select your current room, tap <em>Set Current Room</em>, then use <em>Next Step</em> each time you reach the next waypoint.
          </div>

          <div id="instruction-box">Select your current room and tap Set Current Room to begin</div>

          <div id="status-box">
            Location: <span id="current-location">Unknown</span>
            <br />
            Nav: <span id="nav-status">Inactive</span>
            <br />
            Markers: <span id="marker-count">0</span>
          </div>

          <div id="mini-map-panel">
            <div className="panel-subtitle">Mini map</div>
            <canvas id="nav-mini-map" width="260" height="320"></canvas>
            <div className="mini-map-legend">
              <span><span className="legend-dot legend-current" />You</span>
              <span><span className="legend-dot legend-destination" />Destination</span>
              <span><span className="legend-line" />Route</span>
            </div>
          </div>
        </div>
      </div>

      <div id="node-modal" className="modal">
        <div className="modal-content">
          <h3>Create Node</h3>
          <label>Node ID:</label>
          <input type="text" id="node-id" placeholder="104, junction_A1" />
          <label>Type:</label>
          <select id="node-type">
            <option value="room">Room</option>
            <option value="junction">Junction</option>
            <option value="stairs">Stairs</option>
            <option value="elevator">Elevator</option>
          </select>
          <label>Room Number:</label>
          <input type="text" id="node-room-number" placeholder="104" />
          <label>Floor:</label>
          <select id="node-floor">
            <option value="1">1</option>
            <option value="2">2</option>
          </select>
          <div className="modal-buttons">
            <button className="btn btn-success" id="create-node">Create</button>
            <button className="btn btn-secondary" id="cancel-node">Cancel</button>
          </div>
        </div>
      </div>

      <div id="edge-modal" className="modal">
        <div className="modal-content">
          <h3>Create Edge</h3>
          <div>
            From: <strong id="edge-from"></strong>
          </div>
          <div>
            To: <strong id="edge-to"></strong>
          </div>
          <label>Distance (m):</label>
          <input type="number" id="edge-distance" defaultValue="10" />
          <label>Via:</label>
          <select id="edge-via">
            <option value="hallway">Hallway</option>
            <option value="stairs">Stairs</option>
            <option value="elevator">Elevator</option>
          </select>
          <label>Wheelchair OK:</label>
          <select id="edge-wheelchair">
            <option value="true">Yes</option>
            <option value="false">No</option>
          </select>
          <div className="modal-buttons">
            <button className="btn btn-success" id="create-edge">Create</button>
            <button className="btn btn-secondary" id="cancel-edge">Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;

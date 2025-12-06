// Firebase service stub for CampusNav AR React client
// Firebase is currently disabled; these functions provide mock behavior so the app keeps working.

const mockCrowdData = {};
const CROWD_WEIGHT = 5;
const CROWD_WINDOW_MS = 30000;

function updateMockCrowdData(segmentId, timestamp) {
  if (!segmentId) return;
  if (!mockCrowdData[segmentId]) {
    mockCrowdData[segmentId] = [];
  }
  mockCrowdData[segmentId].push(timestamp);
}

function getMockCrowdData() {
  const now = Date.now();
  const cutoff = now - CROWD_WINDOW_MS;
  const crowdCounts = {};

  Object.keys(mockCrowdData).forEach(segmentId => {
    const recent = mockCrowdData[segmentId].filter(ts => ts >= cutoff);
    mockCrowdData[segmentId] = recent;
    if (recent.length > 0) {
      crowdCounts[segmentId] = recent.length;
    }
  });

  if (Object.keys(crowdCounts).length === 0) {
    crowdCounts['seg_AB'] = Math.floor(Math.random() * 3) + 2;
    crowdCounts['seg_BC'] = Math.floor(Math.random() * 2) + 1;
  }

  return crowdCounts;
}

export default {
  sendSegmentPing(segmentId) {
    updateMockCrowdData(segmentId, Date.now());
    console.log(`Mock ping for segment ${segmentId}`);
  },
  async getCrowdData() {
    return getMockCrowdData();
  },
  pruneOldPings() {
    // No-op for mock implementation
  },
  getSegmentCrowdDensity(segmentId, crowdData) {
    return crowdData[segmentId] || 0;
  },
  calculateCrowdPenalty(density) {
    return density * CROWD_WEIGHT;
  },
  isInitialized() {
    return false;
  },
  CROWD_WEIGHT
};

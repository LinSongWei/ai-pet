function updateDragDirection(state, dx, options = {}) {
  if (Math.abs(dx) < 1) return state.direction;

  const initialThreshold = options.initialThreshold ?? 6;
  const reverseThreshold = options.reverseThreshold ?? 12;
  const candidate = dx > 0 ? "right" : "left";

  if (candidate === state.direction) {
    state.pendingDirection = null;
    state.pendingDistance = 0;
    return state.direction;
  }

  if (candidate !== state.pendingDirection) {
    state.pendingDirection = candidate;
    state.pendingDistance = 0;
  }
  state.pendingDistance += Math.abs(dx);

  const threshold = state.direction ? reverseThreshold : initialThreshold;
  if (state.pendingDistance >= threshold) {
    state.direction = candidate;
    state.pendingDirection = null;
    state.pendingDistance = 0;
  }
  return state.direction;
}

module.exports = { updateDragDirection };

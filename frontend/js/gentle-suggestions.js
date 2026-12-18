(function(root, factory){
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GentleSuggestions = api;
})(typeof window !== 'undefined' ? window : globalThis, function(){
  const DEFAULT_ENABLED = false;
  const SUGGESTIONS = Object.freeze([
    'Do the smallest important task only.',
    'Move a commitment if you can.',
    'Eat, drink water, or rest if that suits you.',
    'Ask someone for help with one thing.',
    'Consider spending less today if that feels useful.'
  ]);

  function shouldShow({ enabled, dismissedDay, today, checkinSpoons, patternSpoons, mediumAt } = {}){
    const spoons = Number.isFinite(checkinSpoons) ? checkinSpoons : patternSpoons;
    return enabled === true && dismissedDay !== today &&
      Number.isFinite(spoons) && Number.isFinite(mediumAt) && spoons < mediumAt;
  }

  return { DEFAULT_ENABLED, SUGGESTIONS, shouldShow };
});

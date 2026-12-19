(function(root, factory){
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TextSize = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function(root){
  const KEY = 'spoonbank:textsize';
  const SIZES = ['normal', 'large', 'larger'];
  // Anything that is not one of the three known sizes counts as normal.
  const clean = v => SIZES.includes(v) ? v : 'normal';
  function load(){ try { return clean(root.localStorage.getItem(KEY)); } catch(e){ return 'normal'; } }
  function apply(v){
    const s = clean(v);
    if (root.document) root.document.documentElement.setAttribute('data-textsize', s);
    return s;
  }
  function set(v){
    const s = apply(v);
    try { root.localStorage.setItem(KEY, s); } catch(e){}
    return s;
  }
  if (root.document){
    apply(load()); // runs in <head>, before the page is drawn
    const wire = () => {
      const cur = load();
      root.document.querySelectorAll('input[name="textSize"]').forEach(r => {
        r.checked = r.value === cur;
        r.addEventListener('change', () => { if (r.checked) set(r.value); });
      });
    };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', wire);
    else wire();
  }
  return { KEY, SIZES, clean, load, set };
});

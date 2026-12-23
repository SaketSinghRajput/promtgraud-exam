/* Runs in the page's own world on AI sites during an exam: stops script-opened file pickers,
   including inputs never added to the document, which content-script listeners cannot see. */
(() => {
  if (window.__promptGuardFiles) return;
  window.__promptGuardFiles = true;
  const isFile = el => String(el.type).toLowerCase() === 'file';
  for (const name of ['click','showPicker']) {
    const original = HTMLInputElement.prototype[name];
    if (original) HTMLInputElement.prototype[name] = function (...args) { if (!isFile(this)) return original.apply(this, args); };
  }
  const dispatch = EventTarget.prototype.dispatchEvent;
  HTMLInputElement.prototype.dispatchEvent = function (event) {
    if (isFile(this) && event.type === 'click') return false;
    return dispatch.call(this, event);
  };
  for (const name of ['showOpenFilePicker','showDirectoryPicker']) {
    if (window[name]) window[name] = () => Promise.reject(new DOMException('File access is disabled during the exam','AbortError'));
  }
})();

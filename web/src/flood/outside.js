// Getting text out of government services that may not allow direct reads from
// other sites. Try a normal request first. If that's refused, load it as a script
// inside a locked-down frame that can't touch this page, and take only plain data back.
export async function readText(url, patience = 20000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(patience) });
  if (!res.ok) throw new Error(`error ${res.status}`);
  return res.text();
}

/** Run url as a script in a sandboxed frame; resolves to the named variables it sets. */
export function readVariables(url, names, patience = 20000) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe"), key = crypto.randomUUID();
    const finish = (fn, v) => { clearTimeout(timer); removeEventListener("message", hear); frame.remove(); fn(v); };
    const hear = (e) => {
      if (e.source !== frame.contentWindow || e.data?.key !== key) return;
      e.data.values ? finish(resolve, JSON.parse(e.data.values)) : finish(reject, new Error("refused"));
    };
    const timer = setTimeout(() => finish(reject, new Error("too slow")), patience);
    addEventListener("message", hear);
    frame.hidden = true;
    frame.setAttribute("sandbox", "allow-scripts");
    const src = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const send = `parent.postMessage({key:${JSON.stringify(key)},values:JSON.stringify(Object.fromEntries(${JSON.stringify(names)}.map(n=>[n,window[n]])))},"*")`;
    const fail = `parent.postMessage({key:${JSON.stringify(key)}},"*")`;
    frame.srcdoc = `<script>function took(){${send}}function fell(){${fail}}</script><script src="${src}" onload="took()" onerror="fell()"></script>`;
    document.body.append(frame);
  });
}

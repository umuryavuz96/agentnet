// Builds the account map page from docs/architecture/accounts.md.
// usage: bun scripts/build-account-map.mjs <accounts.md> <mermaid.min.js> <out.html>
// mermaid.min.js: one file of the mermaid package (dist/mermaid.min.js), inlined into the page. It is not in the repo.
import { readFileSync, writeFileSync } from "node:fs";
import { Marked } from "marked";
const [md, mer, out] = process.argv.slice(2);
const marked = new Marked({ gfm: true });
marked.use({ renderer: {
  code({ text, lang }) {
    if (lang === "mermaid") return `<figure class="dia"><div class="bar"><button data-z="in">+</button><button data-z="out">−</button><button data-z="fit">fit</button><button data-z="full">full width</button><span class="hint">wheel: zoom · drag: move · double click: fit</span></div><div class="vp"><div class="stage"><pre class="mermaid">${text.replace(/&/g,"&amp;").replace(/</g,"&lt;")}</pre></div></div></figure>`;
    return `<pre><code>${text.replace(/&/g,"&amp;").replace(/</g,"&lt;")}</code></pre>`;
  },
  heading({ tokens, depth }) { const t = this.parser.parseInline(tokens), id = t.replace(/<[^>]+>/g,"").replace(/&#39;|&apos;/g,"'").replace(/&amp;/g,"&").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""); return `<h${depth} id="${id}">${t}</h${depth}>`; },
} });
const body = marked.parse(readFileSync(md, "utf8"));
const lib = readFileSync(mer, "utf8").replaceAll("</script", "<\\/script");
const css = `
:root{--bg:#f6f7f9;--card:#fff;--ink:#14181d;--mut:#5b6570;--line:#dfe3e8;--acc:#2f6fd6}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,sans-serif}
main{width:100%;padding:24px clamp(16px,3vw,56px)}
h1,h2,h3{scroll-margin-top:64px}h1{font-size:34px;margin:0 0 8px}h2{font-size:26px;margin:44px 0 10px;border-top:2px solid var(--line);padding-top:20px}h3{font-size:20px;margin:30px 0 8px}
p,li{max-width:1500px}code{background:#e9edf2;padding:1px 5px;border-radius:4px;font:13.5px ui-monospace,Menlo,monospace}
pre:not(.mermaid) code{display:block;padding:12px;overflow:auto}
table{border-collapse:collapse;width:100%;background:var(--card);margin:12px 0;font-size:14.5px}th,td{border:1px solid var(--line);padding:7px 10px;vertical-align:top;text-align:left}th{background:#eef1f5}
nav{position:sticky;top:0;z-index:5;background:#14181dee;padding:8px clamp(16px,3vw,56px);display:flex;gap:14px;flex-wrap:wrap;font-size:14px}nav a{color:#cfe0ff;text-decoration:none}
.dia{margin:14px 0;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.bar{display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--line);background:#eef1f5}.bar button{min-width:40px;height:30px;border:1px solid var(--line);border-radius:6px;background:#fff;cursor:pointer;font-size:14px}.hint{color:var(--mut);font-size:12.5px;margin-left:auto}
.vp{height:min(88vh,1300px);overflow:hidden;cursor:grab;position:relative}.vp.drag{cursor:grabbing}.stage{transform-origin:0 0;position:absolute;left:0;top:0}
.stage svg{max-width:none!important;display:block}pre.mermaid{margin:0;background:none}
`;
// FONT_SCALE (default 1.4) makes the diagram text larger, for the PNG export.
const F = Number(process.env.FONT_SCALE || 1.4);
const js = `
mermaid.initialize({startOnLoad:false,securityLevel:"loose",theme:"default",themeVariables:{fontSize:"${16*F}px"},sequence:{useMaxWidth:false,wrap:true,width:${190*F},messageFontSize:${15*F},actorFontSize:${15*F},noteFontSize:${14*F}},c4:{useMaxWidth:false,c4ShapeMargin:40,diagramMarginX:40,personFontSize:15,boxFontSize:15,messageFontSize:14},flowchart:{useMaxWidth:false,htmlLabels:true,nodeSpacing:70,rankSpacing:130,curve:"basis"}});
(async()=>{
 const nodes=[...document.querySelectorAll("pre.mermaid")];
 for(const n of nodes){ try{ await mermaid.run({nodes:[n]}); }catch(e){ n.textContent="RENDER ERROR: "+e.message; n.style.color="#b00"; } }
 document.querySelectorAll(".dia").forEach(fig=>{
  const vp=fig.querySelector(".vp"),st=fig.querySelector(".stage"),svg=st.querySelector("svg"); if(!svg)return;
  let s=1,x=0,y=0; const box=()=>{const b=svg.getBoundingClientRect();return{w:b.width/s,h:b.height/s}};
  const ap=()=>{st.style.transform="translate("+x+"px,"+y+"px) scale("+s+")"};
  const fit=(wide)=>{const b=box(),W=vp.clientWidth,H=vp.clientHeight; s=wide?W/b.w:Math.min(W/b.w,H/b.h); s=Math.min(s,2.2); x=wide?0:(W-b.w*s)/2; y=wide?0:(H-b.h*s)/2; ap()};
  const zoom=(f,cx,cy)=>{cx??=vp.clientWidth/2;cy??=vp.clientHeight/2;const n=Math.max(.1,Math.min(6,s*f));x=cx-(cx-x)*(n/s);y=cy-(cy-y)*(n/s);s=n;ap()};
  vp.addEventListener("wheel",e=>{e.preventDefault();const r=vp.getBoundingClientRect();zoom(e.deltaY<0?1.15:1/1.15,e.clientX-r.left,e.clientY-r.top)},{passive:false});
  let d=null;vp.addEventListener("pointerdown",e=>{d={x:e.clientX-x,y:e.clientY-y};vp.classList.add("drag");vp.setPointerCapture(e.pointerId)});
  vp.addEventListener("pointermove",e=>{if(d){x=e.clientX-d.x;y=e.clientY-d.y;ap()}});
  vp.addEventListener("pointerup",()=>{d=null;vp.classList.remove("drag")});
  vp.addEventListener("dblclick",()=>fit(false));
  fig.querySelectorAll("button").forEach(b=>b.onclick=()=>{const k=b.dataset.z;k=="in"?zoom(1.25):k=="out"?zoom(.8):k=="fit"?fit(false):fit(true)});
  fit(false);
 });
 document.body.dataset.ready="1";
})();`;
const nav = `<nav><a href="#0-how-to-read-this-map">Key</a><a href="#1-account-types-today">Accounts</a><a href="#2-level-1-system-context">C1</a><a href="#3-level-2-containers">C2</a><a href="#4-level-3-components-of-the-account-and-connect-part-of-the-server">C3</a><a href="#5-multiple-accounts">Multiple</a><a href="#6-login-flows-one-sequence-diagram-each">Logins</a><a href="#7-where-every-credential-lives-and-who-can-read-it">Secrets</a><a href="#8-self-hosted-view-the-same-map-on-someone-else-s-server">Self-hosted</a><a href="#9-gaps-and-decisions">Gaps</a></nav>`;
writeFileSync(out, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>agentnet account map</title><style>${css}</style></head><body>${nav}<main>${body}</main><script>${lib}</script><script>${js}</script></body></html>`);
console.log("ok", out);

// Prototype helpers: icons + the app nav (mirrors web/nav.js). Static content only.
const P = {
  home:['M3 10.5 12 3l9 7.5','M5 9.5V21h14V9.5','M9.5 21v-6h5v6'], matches:['M4 6h16','M4 12h16','M4 18h10'],
  toto:['M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z'],
  plan:['M9 6h11','M9 12h11','M9 18h11','M4 6l1 1 2-2','M4 12l1 1 2-2','M4 18l1 1 2-2'],
  profile:['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z','M4 21a8 8 0 0 1 16 0'],
  phone:['M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2'],
  chev:['M9 6l6 6-6 6'], back:['M15 6l-6 6 6 6'], close:['M6 6l12 12','M18 6 6 18'], up:['M12 19V5','M6 11l6-6 6 6'],
  ext:['M14 4h6v6','M20 4l-9 9','M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  check:['M5 12l5 5L20 7'], doc:['M7 3h7l5 5v13H7z','M14 3v5h5'], spark:['M12 3v4','M12 17v4','M3 12h4','M17 12h4'],
  dots:['M5 12h.01','M12 12h.01','M19 12h.01'], expand:['M4 14v6h6','M20 10V4h-6','M4 20l7-7','M20 4l-7 7'],
};
function ic(n){return `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n].map(d=>`<path d="${d}"/>`).join('')}</svg>`}
document.querySelectorAll('[data-ic]').forEach(e=>{e.insertAdjacentHTML('afterbegin',ic(e.dataset.ic))});
(function nav(){
  const v0=new URLSearchParams(location.search).get('view')||document.body.dataset.default;const vs=document.querySelector(`[data-view="${v0}"]`);const cur=(vs&&vs.dataset.nav)||document.body.dataset.nav||'plan';
  const items=[['home','Home'],['matches','Matches'],['toto','Toto'],['plan','My plan'],['profile','Profile']];
  const hide=(document.body.dataset.navhide||'').split(',');
  const n=document.createElement('nav');n.className='appnav';n.setAttribute('aria-label','Toto');
  n.innerHTML=`<ul style="grid-template-columns:repeat(${items.length-hide.filter(Boolean).length},1fr)">${items.filter(([id])=>!hide.includes(id)).map(([id,l])=>`<li><a href="#" ${id===cur?'aria-current="page"':''}>${ic(id)}<span>${(document.body.dataset['label'+id])||l}</span></a></li>`).join('')}</ul><a class="help" href="tel:211" aria-label="Call 211 for local help, any time" style="flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:.75rem">${ic('phone')}<span>Call 211</span></a>`;
  document.body.append(n);
})();
// ?view=x shows [data-view=x] sections, for capturing flow states.
const view=new URLSearchParams(location.search).get('view');
if(view){document.querySelectorAll('[data-view]').forEach(e=>e.hidden=e.dataset.view!==view)}
else{document.querySelectorAll('[data-view]').forEach((e,i)=>e.hidden=e.dataset.view!==document.body.dataset.default)}

// Gives the three shared tools (added to <main> by their own scripts) stable ids,
// so the "On this page" links can reach them. Runs after those deferred scripts.
(()=>{'use strict';
for(const link of document.querySelectorAll('.guide a[data-tool]')){
 const tool=document.querySelector(link.dataset.tool);
 if(!tool){link.closest('li').hidden=true;continue}
 if(!tool.id)tool.id=link.getAttribute('href').slice(1);
 link.setAttribute('href','#'+tool.id);
 tool.style.scrollMarginTop='16px';
}
if(location.hash){const t=document.getElementById(location.hash.slice(1));if(t)t.scrollIntoView()}
})();

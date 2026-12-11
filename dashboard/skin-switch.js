// Nút đổi giao diện mới (v3) / giao diện cũ. Chỉ đổi thuộc tính data-nhd-skin trên <html>
// và ghi localStorage.nhdSkin; không đụng dữ liệu, API hay các script khác.
(function(){
  'use strict';
  var root=document.documentElement;
  function current(){return root.getAttribute('data-nhd-skin')==='v3'?'v3':'classic'}
  function label(){return current()==='v3'?'Dùng giao diện cũ':'Dùng giao diện mới'}
  function apply(next){
    if(next==='v3')root.setAttribute('data-nhd-skin','v3');else root.removeAttribute('data-nhd-skin');
    try{localStorage.setItem('nhdSkin',next)}catch(_){}
  }
  function mount(){
    var host=document.querySelector('.nhd-sidebar-foot .quick-links');
    if(!host||document.getElementById('nhdSkinSwitch'))return;
    var b=document.createElement('button');
    b.type='button';b.id='nhdSkinSwitch';b.className='nhd-skin-switch';b.textContent=label();
    b.title='Đổi qua lại giữa giao diện mới và giao diện cũ. Chức năng và dữ liệu giữ nguyên.';
    b.addEventListener('click',function(e){e.stopPropagation();apply(current()==='v3'?'classic':'v3');b.textContent=label()});
    host.appendChild(b);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
})();

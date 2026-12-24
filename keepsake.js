/* WL Daily Archive — Save Your Stay. All PDF and personal photo processing is local. */
(() => {
  'use strict';
  const $ = id => document.getElementById('keepsake' + id);
  const ui = Object.fromEntries(['Open','Dialog','Close','Form','Fields','From','To','Title','Photo','ResetPhoto','PhotoStatus','Count','Warning','Progress','Download','Canvas','DateHint','FromButton','FromText','ToButton','ToText','Calendar','CalendarTitle','CalendarDone','CalendarMonth','CalendarPrev','CalendarNext','CalendarDays','CalendarNote'].map(id => [id,$(id)]));
  if (Object.values(ui).some(el => !el)) return;
  const ctx = ui.Canvas.getContext('2d');
  if (!ctx || typeof ui.Dialog.showModal !== 'function') return;
  const DAY = 86400000, MAX_DAYS = 10, MAX_PHOTO_BYTES = 10000000;
  const DEFAULT_TITLE = 'Our Woodloch Stay';
  const dates = new Map();
  const formatDate = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
  const isoDate = time => new Date(time).toISOString().slice(0,10);
  let earliest = '', latest = '', defaultPhoto = null, personalPhoto = null;
  let defaultLoading = false, photoPending = false, busy = false, photoVersion = 0, libraryPromise = null;
  const title = () => ui.Title.value.trim() || DEFAULT_TITLE;
  const photo = () => personalPhoto || defaultPhoto;
  function message(el, value, error = false){
    el.textContent = value; el.hidden = !value; el.classList.toggle('keepsake-error',error);
  }
  function loadImage(src){
    return new Promise((resolve,reject) => {
      const img = new Image();
      img.onload = () => resolve(img); img.onerror = () => reject(new Error('Could not open this photo.'));
      img.src = src;
    });
  }
  let defaultPromise = null;
  function loadDefault(){
    if(defaultPromise) return defaultPromise;
    defaultLoading=true;
    defaultPromise = loadImage('./keepsake-cover.jpg').then(img => {
      defaultPhoto = img; defaultLoading=false; drawCover(); update();
    }).catch(() => {
      defaultPromise = null;defaultLoading=false;
      if(!personalPhoto) message(ui.PhotoStatus,'Default photo could not load. Select your own photo, or continue with a text-only cover.',true);
      drawCover(); update();
    });
    return defaultPromise;
  }

  function selection(){
    const a = ui.From.value, b = ui.To.value;
    if(!a || !b) return {ok:false, label:'Select your visit dates.'};
    const first = Date.parse(a+'T00:00:00Z'), last = Date.parse(b+'T00:00:00Z');
    if(!Number.isFinite(first)||!Number.isFinite(last)||a<earliest||b>latest||b<a)
      return {ok:false,label:'Select valid dates within the archive. Check-out cannot be before check-in.'};
    const count = Math.round((last-first)/DAY)+1;
    if(count>MAX_DAYS) return {ok:false,label:'Select up to '+MAX_DAYS+' days per PDF.'};
    const available = [], missing = [], limited = [];
    for(let time=first;time<=last;time+=DAY){
      const date = isoDate(time), item = dates.get(date);
      if(item && item.available && item.path){
        available.push(item);
        if(item.limited_activities===true) limited.push(date);
      } else missing.push(date);
    }
    return {ok:available.length>0, available, missing, limited, a,b,count,
      label:count+' day'+(count===1?'':'s')+' · '+available.length+' of '+count+' activity sheet'+(count===1?'':'s')+' available.'};
  }

  // Custom calendar: availability is drawn directly from the archive manifest.
  const shortDate = iso => new Date(iso+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  const asTime = iso => Date.parse(iso+'T00:00:00Z');
  const monthStart = iso => iso.slice(0,7)+'-01';
  const addDays = (iso,days) => isoDate(asTime(iso)+days*DAY);
  const moveMonth = (iso,delta) => {
    const d=new Date(asTime(iso)), year=d.getUTCFullYear(), month=d.getUTCMonth()+delta;
    return isoDate(Date.UTC(year,month,Math.min(d.getUTCDate(),new Date(Date.UTC(year,month+1,0)).getUTCDate())));
  };
  let calendarMode='', calendarMonth='', calendarFocus='', backdropPointer=false;
  const dateButton = mode => mode==='from'?ui.FromButton:ui.ToButton;
  const dateValue = mode => mode==='from'?ui.From.value:ui.To.value;
  function dateBounds(mode){
    const min=mode==='to'?ui.From.value:earliest;
    const max=mode==='to'&&min? [latest,addDays(min,MAX_DAYS-1)].sort()[0]:latest;
    return {min,max};
  }
  function syncDateControls(){
    for(const mode of ['from','to']){
      const value=dateValue(mode), label=mode==='from'?'Check-in':'Check-out', button=dateButton(mode);
      const text=mode==='from'?ui.FromText:ui.ToText;
      text.textContent=value?shortDate(value):mode==='to'&&!ui.From.value?'Select check-in first':'Select date';
      text.classList.toggle('keepsake-date-placeholder',!value);
      button.setAttribute('aria-label',label+': '+text.textContent);
      button.setAttribute('aria-expanded',String(calendarMode===mode));
    }
    ui.ToButton.disabled=busy||!ui.From.value;
    ui.FromButton.disabled=busy||!earliest;
  }
  function ensureCheckout(){
    const {min,max}=dateBounds('to');
    if(!min|| (ui.To.value&&(ui.To.value<min||ui.To.value>max)))ui.To.value='';
  }
  function calendarClose(restoreFocus=true){
    const mode=calendarMode;
    calendarMode='';ui.Calendar.hidden=true;
    syncDateControls();
    if(mode&&restoreFocus)dateButton(mode).focus();
  }
  function renderCalendar(focusDay=''){
    if(!calendarMode)return;
    const {min,max}=dateBounds(calendarMode);
    if(!min||!max)return;
    const first=new Date(asTime(calendarMonth)), y=first.getUTCFullYear(), m=first.getUTCMonth();
    const last=isoDate(Date.UTC(y,m+1,0)), leading=first.getUTCDay(), count=new Date(asTime(last)).getUTCDate();
    const firstAllowed=calendarMonth>min?calendarMonth:min;
    const lastAllowed=last<max?last:max;
    const selected=dateValue(calendarMode);
    const candidate=[focusDay,calendarFocus,selected,calendarMode==='to'?ui.From.value:latest,firstAllowed]
      .find(d=>d&&d>=firstAllowed&&d<=lastAllowed);
    calendarFocus=candidate||firstAllowed;
    ui.CalendarTitle.textContent=calendarMode==='from'?'Choose check-in':'Choose check-out';
    const monthMin=monthStart(min),monthMax=monthStart(max);
    // The dropdown allows jumping across years as the historical archive grows.
    if(ui.CalendarMonth.dataset.min!==monthMin||ui.CalendarMonth.dataset.max!==monthMax){
      ui.CalendarMonth.replaceChildren();
      for(let month=monthMin;month<=monthMax;month=moveMonth(month,1)){
        const option=document.createElement('option');option.value=month;
        option.textContent=new Date(asTime(month)).toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
        ui.CalendarMonth.append(option);
      }
      ui.CalendarMonth.dataset.min=monthMin;ui.CalendarMonth.dataset.max=monthMax;
    }
    ui.CalendarMonth.value=calendarMonth;
    ui.CalendarPrev.disabled=calendarMonth<=monthStart(min);
    ui.CalendarNext.disabled=calendarMonth>=monthStart(max);
    ui.CalendarNote.textContent=calendarMode==='to'?'Choose through '+formatDate(max)+'. Missing sheets are not included in the PDF.':'Unavailable sheets can be part of your stay, but are not included in the PDF.';
    ui.CalendarDays.replaceChildren();
    for(let i=0;i<leading;i++){
      const blank=document.createElement('span');blank.setAttribute('aria-hidden','true');ui.CalendarDays.append(blank);
    }
    let focused=null;
    for(let day=1;day<=count;day++){
      const date=isoDate(Date.UTC(y,m,day)), item=dates.get(date);
      const available=Boolean(item?.available&&item.path);
      const allowed=date>=min&&date<=max;
      const button=document.createElement('button');
      button.type='button';button.dataset.date=date;
      button.className='keepsake-calendar-day '+(allowed?(available?'available':'unavailable'):'outside-range')+(date===selected&&allowed?' selected':'');
      button.disabled=!allowed;
      button.tabIndex=allowed&&date===calendarFocus?0:-1;
      button.setAttribute('aria-label',formatDate(date)+', '+(!allowed?'outside permitted date range':available?'activity sheet available':'activity sheet unavailable'));
      button.setAttribute('aria-pressed',String(date===selected&&allowed));
      const number=document.createElement('span');number.textContent=String(day);
      const mark=document.createElement('span');mark.className='availability-mark';mark.textContent=allowed?(available?'✓':'–'):'';
      mark.setAttribute('aria-hidden','true');button.append(number,mark);
      if(allowed)button.addEventListener('click',()=>chooseDate(date));
      ui.CalendarDays.append(button);
      if(allowed&&date===calendarFocus)focused=button;
    }
    if(focusDay&&focused)focused.focus();
    syncDateControls();
  }
  function calendarOpen(mode){
    if(busy||!earliest||!dateBounds(mode).min)return;
    if(calendarMode===mode){calendarClose();return;}
    calendarMode=mode;
    const {min,max}=dateBounds(mode);
    const seed=dateValue(mode)||(mode==='to'?min:max);
    calendarFocus=seed<min?min:seed>max?max:seed;
    calendarMonth=monthStart(calendarFocus);
    ui.Calendar.hidden=false;
    renderCalendar(calendarFocus);
  }
  function chooseDate(date){
    if(!calendarMode||busy)return;
    const mode=calendarMode,{min,max}=dateBounds(mode);
    if(date<min||date>max)return;
    if(mode==='from'){
      ui.From.value=date;ensureCheckout();
      onEdit();
      calendarMode='';calendarOpen('to');
    }else{
      ui.To.value=date;
      onEdit();
      calendarClose();
    }
  }
  function navigateMonth(delta){
    if(!calendarMode)return;
    const {min,max}=dateBounds(calendarMode);
    const proposed=monthStart(moveMonth(calendarMonth,delta));
    if(proposed<monthStart(min)||proposed>monthStart(max))return;
    calendarMonth=proposed;calendarFocus='';
    renderCalendar();
    // A month arrow may have become disabled; leave focus on a valid day.
    const arrow=delta<0?ui.CalendarPrev:ui.CalendarNext;
    if(arrow.disabled)renderCalendar(calendarFocus);
  }
  ui.FromButton.addEventListener('click',()=>calendarOpen('from'));
  ui.ToButton.addEventListener('click',()=>calendarOpen('to'));
  ui.CalendarDone.addEventListener('click',()=>calendarClose());
  ui.CalendarPrev.addEventListener('click',()=>navigateMonth(-1));
  ui.CalendarNext.addEventListener('click',()=>navigateMonth(1));
  ui.CalendarMonth.addEventListener('change',()=>{
    if(!calendarMode)return;
    const {min,max}=dateBounds(calendarMode),month=ui.CalendarMonth.value;
    if(month<monthStart(min)||month>monthStart(max))return;
    calendarMonth=month;calendarFocus='';renderCalendar();
  });
  ui.CalendarDays.addEventListener('keydown',event=>{
    const date=event.target.dataset?.date;
    if(!calendarMode||!date)return;
    const dayOffset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
    let next;
    if(event.key in dayOffset)next=addDays(date,dayOffset[event.key]);
    else if(event.key==='Home')next=addDays(date,-new Date(asTime(date)).getUTCDay());
    else if(event.key==='End')next=addDays(date,6-new Date(asTime(date)).getUTCDay());
    else if(event.key==='PageUp')next=moveMonth(date,-1);
    else if(event.key==='PageDown')next=moveMonth(date,1);
    else return;
    event.preventDefault();
    const {min,max}=dateBounds(calendarMode);next=next<min?min:next>max?max:next;
    calendarMonth=monthStart(next);calendarFocus=next;renderCalendar(next);
  });
  function outsideDialog(event){
    if(event.target!==ui.Dialog)return false;
    const r=ui.Dialog.getBoundingClientRect();
    return event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom;
  }
  ui.Dialog.addEventListener('pointerdown',event=>{backdropPointer=outsideDialog(event);});
  ui.Dialog.addEventListener('click',event=>{
    const outside=backdropPointer&&outsideDialog(event);backdropPointer=false;
    if(outside&&!busy){ui.Dialog.close();return;}
    const path=event.composedPath();
    if(calendarMode&&!path.includes(ui.Calendar)&&!path.includes(ui.FromButton)&&!path.includes(ui.ToButton))calendarClose(false);
  });

  function dateRange(){
    const a = ui.From.value, b = ui.To.value;
    if(a && b && b>=a) return a===b ? formatDate(a) : formatDate(a)+' – '+formatDate(b);
    return 'Your visit dates';
  }
  // A single canvas is both the live preview and the actual PDF cover. No font
  // encoding restrictions on personal titles, and no cropping of personal images.
  const PAGE_W=612,PAGE_H=792;
  function wrapText(value,maxWidth){
    const lines=[];
    let line='';
    for(const word of value.split(/\s+/u)){
      const next=line?line+' '+word:word;
      if(ctx.measureText(next).width<=maxWidth){line=next;continue;}
      if(line){lines.push(line);line='';}
      // Keep exceptionally long unbroken words within the printable margins.
      for(const char of Array.from(word)){
        if(line && ctx.measureText(line+char).width>maxWidth){lines.push(line);line='';}
        line+=char;
      }
    }
    if(line)lines.push(line);
    return lines.length?lines:[DEFAULT_TITLE];
  }
  function drawCover(){
    ctx.setTransform(ui.Canvas.width/PAGE_W,0,0,ui.Canvas.height/PAGE_H,0,0);
    ctx.fillStyle='#fffefa';ctx.fillRect(0,0,PAGE_W,PAGE_H);
    ctx.strokeStyle='#d5dfd9';ctx.lineWidth=1;ctx.strokeRect(23,23,PAGE_W-46,PAGE_H-46);
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#276b70';
    ctx.fillRect(274,83,64,2);
    ctx.fillStyle='#263b47';
    let fontSize=35, lines=[];
    for(;fontSize>=17;fontSize--){
      ctx.font=fontSize+'px Georgia, serif';lines=wrapText(title(),508);
      if(lines.length*fontSize*1.19<=112)break;
    }
    const lineHeight=fontSize*1.19, centerY=156;
    for(let i=0;i<lines.length;i++) ctx.fillText(lines[i],306,centerY+(i-(lines.length-1)/2)*lineHeight);
    ctx.fillStyle='#64767b';ctx.font='17px Arial, sans-serif';
    ctx.fillText(dateRange(),306,231,516);
    const img=photo();
    if(img){
      const maxW=522,maxH=410, scale=Math.min(maxW/img.naturalWidth,maxH/img.naturalHeight);
      const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
      ctx.drawImage(img,(PAGE_W-w)/2,274+(410-h)/2,w,h);
    } else {
      ctx.strokeStyle='#d5dfd9';ctx.beginPath();ctx.moveTo(175,467);ctx.lineTo(437,467);ctx.stroke();
      ctx.fillStyle='#64767b';ctx.font='italic 19px Georgia, serif';ctx.fillText('A collection of your daily activity sheets',306,490);
    }
    ctx.fillStyle='#276b70';ctx.font='13px Arial, sans-serif';ctx.fillText('Daily Activity Sheet Collection',306,708);
    ctx.fillStyle='#64767b';ctx.font='11px Arial, sans-serif';ctx.fillText('wldailyarchive.com',306,733);
    ui.Canvas.setAttribute('aria-label',title()+', '+dateRange()+', '+(personalPhoto?'personal photo':defaultPhoto?'Woodloch sunset photo':'text-only cover'));
  }
  function update(){
    syncDateControls();
    const chosen = selection();
    ui.Count.textContent = chosen.label;
    const warnings=[];
    if(chosen.missing?.length) warnings.push('Unavailable (not included): '+chosen.missing.map(formatDate).join('; ')+'.');
    if(chosen.limited?.length) warnings.push('Limited activity schedule included: '+chosen.limited.map(formatDate).join('; ')+'.');
    message(ui.Warning,warnings.join(' '));
    ui.Download.disabled = busy || photoPending || (defaultLoading&&!personalPhoto) || !chosen.ok;
    drawCover();
  }
  function onEdit(){
    if(!busy)message(ui.Progress,'');
    update();
  }
  function resetPhoto(){
    photoVersion++; photoPending=false; personalPhoto=null;ui.Photo.value='';
    ui.ResetPhoto.hidden=true;message(ui.PhotoStatus,'');
    if(!defaultPhoto)loadDefault();
    onEdit();
  }
  // Safari may decode HEIC natively. Other browsers use a local, lazy-loaded
  // HEIC/HEIF decoder (heic-to v1.6.7; see heic-to-LICENSE.txt). Files never
  // leave the device, and normal JPG/PNG/WebP selections load no extra library.
  let heicPromise=null;
  function loadHeicConverter(){
    if(typeof window.HeicTo==='function')return Promise.resolve(window.HeicTo);
    if(heicPromise)return heicPromise;
    heicPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='./heic-to.js';
      const timer=setTimeout(()=>{script.remove();reject(new Error('HEIC converter took too long to load.'));},20000);
      script.onload=()=>{
        clearTimeout(timer);
        if(typeof window.HeicTo==='function')resolve(window.HeicTo);
        else{script.remove();reject(new Error('HEIC converter could not initialize.'));}
      };
      script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('HEIC converter could not load.'));};
      document.head.append(script);
    }).catch(err=>{heicPromise=null;throw err;});
    return heicPromise;
  }
  function convertHeic(converter,file){
    let timer;
    return Promise.race([
      Promise.resolve().then(()=>converter({blob:file,type:'image/jpeg',quality:.94})),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('HEIC conversion timed out.')),45000);})
    ]).finally(()=>clearTimeout(timer));
  }
  ui.Photo.addEventListener('change',async()=>{
    const file=ui.Photo.files?.[0], token=++photoVersion;
    if(!file){photoPending=false;resetPhoto();return;}
    const heic=/^image\/hei[cf](?:-sequence)?$/i.test(file.type)||/\.hei[cf]$/i.test(file.name);
    const standard=/^image\/(jpeg|png|webp)$/i.test(file.type)||((!file.type||file.type==='application/octet-stream')&&/\.(jpe?g|png|webp)$/i.test(file.name));
    if(file.size>MAX_PHOTO_BYTES||!(heic||standard)){
      ui.Photo.value='';personalPhoto=null;photoPending=false;ui.ResetPhoto.hidden=true;
      const sizeMB=Math.ceil(file.size/10000)/100;
      const error=file.size>MAX_PHOTO_BYTES
        ? 'Selected photo is '+sizeMB.toLocaleString('en-US',{maximumFractionDigits:2})+' MB. Maximum size is 10 MB.'
        : 'Unsupported photo format. Choose a JPG, PNG, WebP, HEIC or HEIF image.';
      message(ui.PhotoStatus,error,true);onEdit();return;
    }
    photoPending=true;message(ui.PhotoStatus,heic?'Preparing your iPhone photo…':'Preparing your photo…');update();
    const urls=[];
    function readBlob(blob){
      const url=URL.createObjectURL(blob);urls.push(url);
      return loadImage(url);
    }
    try{
      let img;
      try{img=await readBlob(file);}
      catch(error){
        if(!heic)throw error;
        if(token!==photoVersion)return;
        message(ui.PhotoStatus,'Converting HEIC photo…');
        const converter=await loadHeicConverter();
        if(token!==photoVersion)return;
        const jpeg=await convertHeic(converter,file);
        if(token!==photoVersion)return;
        if(!(jpeg instanceof Blob)||!jpeg.size)throw new Error('HEIC converter returned no image.');
        img=await readBlob(jpeg);
      }
      if(token!==photoVersion)return;
      // Keep a downscaled, orientation-correct offscreen image. Source bytes
      // and EXIF information are never uploaded or embedded in the PDF.
      const scale=Math.min(1,1800/Math.max(img.naturalWidth,img.naturalHeight));
      const clean=document.createElement('canvas');
      clean.width=Math.max(1,Math.round(img.naturalWidth*scale));
      clean.height=Math.max(1,Math.round(img.naturalHeight*scale));
      const c=clean.getContext('2d');c.fillStyle='#fffefa';c.fillRect(0,0,clean.width,clean.height);c.drawImage(img,0,0,clean.width,clean.height);
      const resized=await loadImage(clean.toDataURL('image/jpeg',.91));
      if(token!==photoVersion)return;
      personalPhoto=resized;ui.ResetPhoto.hidden=false;message(ui.PhotoStatus,'Personal photo selected.');
    }catch(err){
      if(token!==photoVersion)return;
      personalPhoto=null;ui.Photo.value='';ui.ResetPhoto.hidden=true;console.error('Photo processing failed:',err);message(ui.PhotoStatus,heic?'Unable to convert that HEIC/HEIF photo. Try another photo or a JPG version.':'Unable to read that image. Try another JPG, PNG, WebP, HEIC or HEIF.',true);
    }finally{
      for(const url of urls)URL.revokeObjectURL(url);
      if(token===photoVersion){photoPending=false;onEdit();}
    }
  });
  ui.ResetPhoto.addEventListener('click',resetPhoto);
  for(const el of [ui.From,ui.To,ui.Title]) el.addEventListener('input',onEdit);
  ui.From.addEventListener('change',()=>{ensureCheckout();onEdit();});
  ui.To.addEventListener('change',onEdit);
  ui.Open.addEventListener('click',()=>{
    ui.Dialog.showModal();
    loadDefault();
    update();
  });
  ui.Close.addEventListener('click',()=>{if(!busy)ui.Dialog.close();});
  ui.Dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();else if(calendarMode){event.preventDefault();calendarClose();}});
  ui.Dialog.addEventListener('close',()=>{backdropPointer=false;calendarClose(false);resetPhoto();ui.Open.focus();});
  function loadLibrary(){
    if(window.PDFLib?.PDFDocument)return Promise.resolve(window.PDFLib);
    if(libraryPromise)return libraryPromise;
    libraryPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='./pdf-lib.js';
      script.onload=()=>window.PDFLib?.PDFDocument?resolve(window.PDFLib):reject(new Error('PDF library could not initialize.'));
      script.onerror=()=>{script.remove();reject(new Error('Could not load the PDF library.'));};
      document.head.append(script);
    }).catch(err=>{libraryPromise=null;throw err;});
    return libraryPromise;
  }
  function coverBlob(){
    drawCover();
    return new Promise((resolve,reject)=>ui.Canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Unable to generate the cover.')),'image/jpeg',.94));
  }
  function saveDownload(bytes,name){
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
    const a=document.createElement('a');a.href=url;a.download=name;
    document.body.append(a);a.click();a.remove();
    // Give Safari and other mobile browsers time to start consuming the Blob.
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  ui.Form.addEventListener('submit',async(event)=>{
    event.preventDefault();
    const chosen=selection();
    if(busy||photoPending||(defaultLoading&&!personalPhoto)||!chosen.ok)return;
    calendarClose(false);busy=true;ui.Fields.disabled=true;ui.Close.disabled=true;update();
    message(ui.Progress,'Preparing your PDF…');
    try{
      const [{PDFDocument},cover]=await Promise.all([loadLibrary(),coverBlob()]);
      const pdf=await PDFDocument.create();
      pdf.setTitle(title());pdf.setSubject('Woodloch daily activity sheets, '+chosen.a+' to '+chosen.b);pdf.setCreator('WL Daily Archive');
      const first=pdf.addPage([PAGE_W,PAGE_H]);
      const image=await pdf.embedJpg(await cover.arrayBuffer());
      first.drawImage(image,{x:0,y:0,width:PAGE_W,height:PAGE_H});
      for(let i=0;i<chosen.available.length;i++){
        const item=chosen.available[i];message(ui.Progress,'Adding sheet '+(i+1)+' of '+chosen.available.length+' — '+formatDate(item.date)+'…');
        try{
          const response=await fetch(item.path);
          if(!response.ok)throw new Error('HTTP '+response.status);
          const source=await PDFDocument.load(await response.arrayBuffer());
          const pages=await pdf.copyPages(source,source.getPageIndices());
          for(const page of pages)pdf.addPage(page);
        }catch(err){
          console.error('Stay PDF failed:',item.date,err);
          throw new Error('Could not include the sheet for '+formatDate(item.date)+'. Please try again. No incomplete PDF was downloaded.');
        }
      }
      message(ui.Progress,'Finalizing your PDF…');
      const bytes=await pdf.save();
      saveDownload(bytes,'Woodloch-Stay-'+chosen.a+(chosen.a===chosen.b?'':'-to-'+chosen.b)+'.pdf');
      message(ui.Progress,'Your PDF is ready. If prompted, save it to your device.');
    }catch(err){
      console.error(err);message(ui.Progress,err?.message||'Unable to create your PDF. Please try again.',true);
    }finally{
      busy=false;ui.Fields.disabled=false;ui.Close.disabled=false;update();
    }
  });
  window.WLKeepsake={
    setArchive(items,today){
      dates.clear();
      for(const item of items)if(item&&/^\d{4}-\d{2}-\d{2}$/.test(item.date))dates.set(item.date,item);
      const ordered=[...dates.keys()].sort();
      if(!ordered.length||!items.some(item=>item.available&&item.path))return;
      earliest=ordered[0];latest=today;
      ensureCheckout();
      ui.DateHint.textContent='Archive begins '+formatDate(earliest)+'. Both dates included; up to '+MAX_DAYS+' days per PDF.';
      ui.Open.disabled=false;update();
    }
  };
})();

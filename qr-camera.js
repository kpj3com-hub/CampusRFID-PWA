// Local-only decoder. No camera data is uploaded.
export async function scanQr(title,cancelLabel){
 if(!navigator.mediaDevices?.getUserMedia||typeof globalThis.jsQR!=='function')throw new Error('QR_CAMERA_UNAVAILABLE');
 const dialog=document.createElement('dialog'), heading=document.createElement('h2'), video=document.createElement('video'), cancel=document.createElement('button');
 heading.textContent=title;cancel.textContent=cancelLabel;cancel.type='button';
 video.autoplay=true;video.muted=true;video.playsInline=true;video.style.width='100%';video.style.maxHeight='60vh';
 dialog.append(heading,video,cancel);document.body.append(dialog);
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
 let stream,frame,timer,done=false,finish;
 const hide=()=>{if(document.hidden)finish?.(null)};
 const leave=()=>finish?.(null);
 try{
  return await new Promise((resolve,reject)=>{
   finish=(raw,error)=>{if(done)return;done=true;error?reject(error):resolve(raw)};
   dialog.addEventListener('cancel',e=>{e.preventDefault();finish(null)});
   cancel.addEventListener('click',leave);dialog.addEventListener('close',leave);
   document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',leave);
   dialog.showModal();timer=setTimeout(leave,60000);
   navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false}).then(async camera=>{
    if(done){camera.getTracks().forEach(t=>t.stop());return}
    stream=camera;video.srcObject=camera;await video.play();
    let last=0;
    const tick=now=>{
     if(done)return;
     try{
      if(now-last>=160&&video.readyState>=2&&video.videoWidth&&ctx){
       last=now;const scale=Math.min(1,1280/video.videoWidth);
       canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);
       ctx.drawImage(video,0,0,canvas.width,canvas.height);
       const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
       const qr=globalThis.jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'dontInvert'});
       if(qr?.data){finish(qr.data);return}
      }
      frame=requestAnimationFrame(tick);
     }catch{finish(null,new Error('QR_CAMERA_UNAVAILABLE'))}
    };
    frame=requestAnimationFrame(tick);
   }).catch(()=>finish(null,new Error('QR_CAMERA_UNAVAILABLE')));
  });
 }finally{
  done=true;clearTimeout(timer);cancelAnimationFrame(frame);
  document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',leave);
  stream?.getTracks().forEach(t=>t.stop());video.srcObject=null;
  if(dialog.open)dialog.close();dialog.remove();
 }
}

export const qrImageTypes = ['image/png','image/jpeg','image/webp'];

export async function scanQrImage(file) {
  if (!file || !qrImageTypes.includes(file.type) || !file.size || file.size > 12 * 1024 * 1024) {
    throw new Error('QR_IMAGE_INVALID');
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1,2048 / Math.max(bitmap.width,bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(bitmap.width * scale));
    canvas.height = Math.max(1,Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d',{willReadFrequently:true});
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const pixels = context.getImageData(0,0,canvas.width,canvas.height);
    const code = globalThis.jsQR(pixels.data,pixels.width,pixels.height);
    if (code?.data) return code.data;
  } catch {
    throw new Error('QR_IMAGE_INVALID');
  } finally {
    bitmap?.close();
  }
  throw new Error('QR_IMAGE_NOT_FOUND');
}

export async function pasteQrImage() {
  let items;
  try {
    items = await navigator.clipboard.read();
  } catch {
    throw new Error('QR_CLIPBOARD_UNAVAILABLE');
  }
  for (const item of items) {
    const type = qrImageTypes.find(value => item.types.includes(value));
    if (type) return scanQrImage(await item.getType(type));
  }
  throw new Error('QR_CLIPBOARD_EMPTY');
}

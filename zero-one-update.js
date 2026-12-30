/* App assets only. This module never reads, clears or migrates user/auth storage. */
(function(root){
  'use strict';
  const validId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
  const authReturn=url=>['code','state','error','id_token','access_token'].some(key=>url.searchParams.has(key)||new URLSearchParams(url.hash.slice(1)).has(key));
  function validateRelease(value,app){
    if(value?.schema!==1||value.app!==app||!validId(value.buildId)||!Array.isArray(value.files)||!value.files.length||value.files.length>300)throw Error('配信情報を確認できません。');
    const names=new Set();for(const item of value.files){if(typeof item.path!=='string'||!/^[-\w./]+$/.test(item.path)||item.path.startsWith('/')||item.path.split('/').some(p=>!p||p==='.'||p==='..')||!validId(item.sha256)||names.has(item.path))throw Error('配信情報を確認できません。');names.add(item.path);}
    if(!names.has('index.html'))throw Error('配信情報を確認できません。');return value;
  }
  async function verifyAsset(response,expected){if(!response.ok||response.type==='opaque')throw Error('更新ファイルを取得できません。');const bytes=await response.clone().arrayBuffer();const digest=await crypto.subtle.digest('SHA-256',bytes);const actual=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');if(actual!==expected)throw Error('配信の完了を確認できません。少し待って再試行してください。');return response;}
  function rpc(worker,message,timeout=4000){return new Promise((resolve,reject)=>{const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();reject(Error('更新の準備が完了しませんでした。再試行してください。'));},timeout);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data);};worker.postMessage(message,[channel.port2]);});}
  function start({app,buildId,swPath='',versionMount='',version='',guard=()=>root.ZeroOneUpdateGuard?.(),base=new URL('./',location.href)}){
    if(!validId(buildId))return null;
    let latest=null,checking=null,applying=false,lastCheck=0,registration=null,panel,message,button;
    base=new URL(base);
    function protection(){try{const state=guard();if(!state||state.ready===false)return '保存機能の準備が終わってから更新してください。';if(state.busy)return '保存・同期が完了してから更新してください。';if(state.dirty)return state.message||'編集中の内容を保存してから更新してください。';return '';}catch{return '保存状態を確認できないため更新を停止しました。';}}
    function draw(text){if(!panel){panel=document.createElement('aside');panel.id='zeroOneUpdateNotice';panel.className='zou-notice';panel.setAttribute('aria-label','アプリの更新');message=document.createElement('p');message.id='zeroOneUpdateMessage';message.setAttribute('role','status');button=document.createElement('button');button.type='button';button.textContent='更新する';button.setAttribute('aria-describedby',message.id);button.addEventListener('click',apply);panel.append(message,button);document.body.append(panel);}panel.hidden=!latest;message.textContent=text||'新しいバージョンがあります';button.disabled=applying||!navigator.onLine;}
    function publishClient(){navigator.serviceWorker?.controller?.postMessage({type:'ZERO_ONE_CLIENT_BUILD',buildId});}
    async function released(){const url=new URL('app-version.json',base);url.searchParams.set('check',String(Date.now()));const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);try{const response=await fetch(url,{cache:'no-store',credentials:'omit',signal:controller.signal});if(!response.ok)throw Error('配信情報を取得できません。');return validateRelease(await response.json(),app);}finally{clearTimeout(timer);}}
    async function appRegistration(){const existing=await navigator.serviceWorker.getRegistration(base.href);if(existing){if(existing.scope!==base.href)throw Error('更新の制御範囲を確認できません。');return existing;}if(!navigator.onLine||authReturn(new URL(location.href)))throw Error('接続処理または通信復帰が完了してから更新してください。');return navigator.serviceWorker.register(new URL(swPath,base),{scope:base.href,updateViaCache:'none'});}
    async function workerReady(target){registration??=await appRegistration();await registration.update();const deadline=Date.now()+15000;while(Date.now()<deadline){const worker=registration.waiting||registration.active;if(worker){try{const info=await rpc(worker,{type:'ZERO_ONE_RELEASE_INFO'},1500);if(info.buildId===target.buildId&&info.ready)return worker;}catch{}}await new Promise(resolve=>setTimeout(resolve,100));}throw Error('更新の準備が完了していません。少し待って再試行してください。');}
    async function check(force=false){ // 自動確認とアイコンからの確認を共有します。
      if(checking)return checking; // 実行中の通信に合流します。
      if(applying)return '更新を準備しています…'; // 切替処理を中断しません。
      if(!navigator.onLine)return 'オフラインです。接続後に再試行してください。'; // オフライン時は判定しません。
      if(authReturn(new URL(location.href)))return '接続処理の完了後にお試しください。'; // 認証用のURLを保持します。
      if(document.hidden||(!force&&Date.now()-lastCheck<60000))return; // 手動操作だけ確認間隔を省きます。
      lastCheck=Date.now(); // 自動確認を連続させません。
      checking=(async()=>{ // 配信情報だけを取得します。
        try{ // 通信失敗と最新版を区別します。
          const release=await released(); // キャッシュを使わず配信情報を検証します。
          latest=release.buildId===buildId?null:release; // 起動中の版と照合します。
          if(latest||panel)draw(); // 適用は既存の「更新する」に任せます。
          return latest?'新しいバージョンがあります':'最新版です'; // 操作した場所で結果を知らせます。
        }catch{ // 前回取得した新版情報は破棄しません。
          if(panel&&latest)draw('通信状況を確認して再試行してください。'); // 既存の案内も更新します。
          return '確認できませんでした。再試行してください。'; // 最新版と誤表示しません。
        }finally{checking=null;} // 次の確認を受け付けます。
      })(); // 確認を開始します。
      return checking; // 手動操作に同じ結果を返します。
    } // 版の確認を終了します。
    async function apply(){if(applying||!latest)return;const reason=protection();if(reason){draw(reason);return;}if(!navigator.onLine){draw('通信復帰後に更新してください。');return;}applying=true;draw('更新を準備しています…');let locked=[];
      try{const release=await released();if(release.buildId!==latest.buildId){latest=release.buildId===buildId?null:release;throw Error('配信版が変わりました。もう一度確認してください。');}
        let worker;if(swPath)worker=await workerReady(release);else{for(const file of release.files){const url=new URL(file.path,base);url.searchParams.set('build',release.buildId);const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);try{await verifyAsset(await fetch(url,{cache:'no-store',credentials:'omit',signal:controller.signal}),file.sha256);}finally{clearTimeout(timer);}}}
        const finalReason=protection();if(finalReason)throw Error(finalReason);if(authReturn(new URL(location.href)))throw Error('接続処理が終わってから更新してください。');
        // Lock user input only for the final activation, after downloads and a second guard.
        locked=[...document.body.children].filter(el=>el!==panel&&!el.inert);locked.forEach(el=>el.inert=true);
        if(worker){const result=await rpc(worker,{type:'ZERO_ONE_APPLY_UPDATE',buildId:release.buildId},10000);if(!result.accepted)throw Error('更新の準備が完了していません。');await new Promise((resolve,reject)=>{if(worker.state==='activated')return resolve();const timer=setTimeout(()=>{worker.removeEventListener('statechange',changed);reject(Error('更新の切替を確認できません。再試行してください。'));},10000);const changed=()=>{if(worker.state==='activated'){clearTimeout(timer);worker.removeEventListener('statechange',changed);resolve();}};worker.addEventListener('statechange',changed);changed();});}
        const afterActivation=protection();if(afterActivation)throw Error(afterActivation);if(authReturn(new URL(location.href)))throw Error('接続処理が終わってから更新してください。');
        // Preserve the standalone path and unrelated parameters/hash. Never alter OAuth returns.
        const destination=new URL(location.href);destination.searchParams.set('zeroOneBuild',release.buildId);location.replace(destination.href);
      }catch(error){locked.forEach(el=>el.inert=false);applying=false;draw(error.message||'更新できませんでした。現在のアプリを引き続き利用できます。');}
    }
    function mountCheck(mount,label){ // 既存の版表示に手動確認を添えます。
      const host=mount.querySelector('.app-info-section')||mount; // CANVASでは設定のスクロール範囲内に収めます。
      const row=document.createElement('div'); // 画面を覆わない行を設けます。
      row.className='zou-version'; // 既存の版表示の配色を継承します。
      const status=document.createElement('span'); // 結果は版表示の位置に一時表示します。
      status.setAttribute('role','status'); // 読み上げで結果を通知します。
      status.textContent=label; // 起動した版を示します。
      const icon=document.createElement('button'); // キーボードとタッチに対応します。
      icon.type='button'; // フォームの送信を防ぎます。
      icon.className='zou-check'; // 専用の操作範囲を指定します。
      icon.title='最新版を確認する'; // マウス操作で説明を表示します。
      icon.setAttribute('aria-label',icon.title); // アイコンの目的を読み上げます。
      icon.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10a8 8 0 1 0-.8 6M20 4v6h-6"/></svg>'; // 回転矢印を描画します。
      let reset; // 前回の表示タイマーを保持します。
      icon.addEventListener('click',async()=>{ // 明示操作では直前の確認からの経過時間を問いません。
        if(icon.disabled)return; // 連打を防ぎます。
        clearTimeout(reset); // 前の結果が途中で戻るのを防ぎます。
        icon.disabled=true; // 通信中の操作を止めます。
        status.textContent='確認中…'; // 確認の開始を伝えます。
        try{ // 確認だけでは画面を切り替えません。
          status.textContent=await check(true)||label; // 自動確認と同じ検証を行います。
          const dialog=host.closest('dialog[open]'); // モーダルの背後のボタンは操作できません。
          if(dialog&&latest&&panel&&panel.parentNode!==host){ // 新版がある場合だけ案内を移します。
            host.append(panel); // 設定内で既存の保存保護付きボタンを使います。
            dialog.addEventListener('close',()=>document.body.append(panel),{once:true}); // 閉じたら通常の案内に戻します。
          } // モーダル内での表示を終えます。
        }finally{ // 失敗時も再試行を可能にします。
          icon.disabled=false; // 操作を再開します。
          reset=setTimeout(()=>{status.textContent=label;},5000); // 版表示へ戻します。
        } // 表示を復帰させます。
      }); // 手動確認の設定を終えます。
      row.append(status,icon); // 版情報の右にアイコンを置きます。
      host.append(row); // アプリ固有の情報欄に追加します。
    } // 操作部品の生成を終えます。
    if(versionMount){const mount=document.querySelector(versionMount);if(mount)mountCheck(mount,'アプリ版：'+(version?'v'+version+'（'+buildId.slice(0,12)+'）':buildId.slice(0,12)));} // 対象の情報欄がある場合に設置します。
    publishClient();navigator.serviceWorker?.addEventListener('controllerchange',publishClient); // Never auto-reload a retained editor.
    if(swPath&&'serviceWorker'in navigator&&!authReturn(new URL(location.href)))appRegistration().then(r=>{registration=r;publishClient();}).catch(()=>{});
    const foreground=()=>{if(!document.hidden){publishClient();check();}};window.addEventListener('pageshow',foreground);window.addEventListener('focus',foreground);document.addEventListener('visibilitychange',foreground);window.addEventListener('online',()=>{if(panel)draw();foreground();});window.addEventListener('offline',()=>{if(panel)draw();});setInterval(foreground,300000);check();
    return {check,apply,get current(){return buildId;},get available(){return latest?.buildId||null;}};
  }
  const api={start,validateRelease,verifyAsset,authReturn,validId};if(typeof module!=='undefined'&&module.exports)module.exports=api;else{root.ZeroOneUpdate=api;const boot=()=>{const meta=document.querySelector('meta[name="zero-one-build"]');if(meta){const entry=new URL(location.href);if(meta.dataset.entryParam&&(entry.protocol==='https:'||['localhost','127.0.0.1'].includes(entry.hostname))&&!authReturn(entry)&&entry.searchParams.get(meta.dataset.entryParam)!==meta.dataset.entryValue)return;root.zeroOneUpdater=start({app:meta.dataset.app,buildId:meta.content,swPath:meta.dataset.worker||'',versionMount:meta.dataset.versionMount||'',version:meta.dataset.version||''});}};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();}
})(globalThis);

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import { getAuth,onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import { getFirestore,doc,onSnapshot } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';
import { hasPanelEntry } from './comissao-entrada.js?v=20261124-cifras-v1';
import { preparePaste, convertPrepared, previewLines } from './conversor-cifras-core.js?v=20261129-preview-v9';
const firebase=initializeApp({
  apiKey: 'AIzaSyAg9w5QohkcmXUFRgLfSI5Sh1chnCD1Owc',
  authDomain: 'repertorio-ipcvt.firebaseapp.com',
  projectId: 'repertorio-ipcvt',
  storageBucket: 'repertorio-ipcvt.firebasestorage.app',
  messagingSenderId: '774659782213',
  appId: '1:774659782213:web:5e9cbf88fec30eb382152c'
},'ipcvt-comissao');
const auth=getAuth(firebase),db=getFirestore(firebase),$=id=>document.getElementById(id);
let allowed=false,stop=null,seq=0,pending=null,original='',song='cifra-ipcvt';
let accessTimer=null;
const setGateMessage=(title,msg)=>{$('gate').querySelector('h1').textContent=title;$('gate-message').textContent=msg;};
function gate(msg,loading=false){allowed=false;$('gate').hidden=false;$('app').hidden=true;setGateMessage(loading?'Verificando acesso':'Acesso ao conversor',msg);pending=null;prepared=null;$('paste-box').value='';$('source-info').textContent='';original='';$('editor').value='';render()}
function clearAccessTimer(){clearTimeout(accessTimer);accessTimer=null}
function deadline(p,ms,msg){let t;return Promise.race([p,new Promise((_,reject)=>{t=setTimeout(()=>reject(Error(msg)),ms)})]).finally(()=>clearTimeout(t))}
function startAuth(){
  let firstTimer=setTimeout(()=>{gate('O serviço de login não respondeu. Atualize a página ou volte à Comissão.')},12000);
  onAuthStateChanged(auth,async user=>{
    clearTimeout(firstTimer);const id=++seq;stop?.();stop=null;clearAccessTimer();
    gate('Conferindo sua conta Google...',true);
    if(!user){gate('Entre no Painel da Comissão e abra a ferramenta pelo painel.');return}
    try{
      const token=await deadline(user.getIdTokenResult(),12000,'A validação da conta Google demorou demais. Abra novamente a Comissão.');
      if(id!==seq)return;
      const email=(user.email||'').trim().toLowerCase();
      if(!email||!user.emailVerified||token.claims.firebase?.sign_in_provider!=='google.com'){gate('Entre com uma conta Google verificada e autorizada.');return}
      if(!hasPanelEntry('cifras',user.uid)){gate('A entrada desta aba expirou ou não foi registrada. Abra o Conversor novamente pelo Painel da Comissão.');return}
      setGateMessage('Verificando acesso','Consultando sua autorização no Firebase...');
      accessTimer=setTimeout(()=>{if(id===seq&&!allowed)gate('A consulta de autorização não respondeu. Confira a conexão e tente novamente pela Comissão.')},12000);
      stop=onSnapshot(doc(db,'comissao_acessos',email),{includeMetadataChanges:true},snap=>{
        if(id!==seq)return;
        // Não liberar acesso com uma resposta apenas do cache.
        if(snap.metadata?.fromCache)return;
        clearAccessTimer();
        if(!snap.exists()||snap.data().ativo!==true){gate('Sua conta não está autorizada na Comissão.');return}
        allowed=true;$('gate').hidden=true;$('app').hidden=false;
      },error=>{if(id!==seq)return;clearAccessTimer();gate('Não foi possível verificar a autorização no Firebase ('+(error.code||'falha de conexão')+').')});
    }catch(error){if(id===seq){clearAccessTimer();gate(error.message||'Não foi possível validar sua sessão.')}}
  },error=>{clearTimeout(firstTimer);clearAccessTimer();gate('Falha ao iniciar o login ('+(error.code||'erro de conexão')+').')});
}
function theme(){const dark=document.documentElement.dataset.portalTheme==='dark';$('theme').querySelector('i').className=dark?'ph ph-sun':'ph ph-moon-stars';$('theme').setAttribute('aria-label',dark?'Ativar modo claro':'Ativar modo escuro');$('theme').setAttribute('aria-pressed',String(dark));document.querySelector('meta[name=theme-color]').content=dark?'#252b34':'#eef6ff'}
$('theme').onclick=()=>{document.documentElement.dataset.portalTheme=document.documentElement.dataset.portalTheme==='dark'?'light':'dark';try{localStorage.setItem('ipcvt-portal-theme',document.documentElement.dataset.portalTheme)}catch{}theme()};theme();
function status(s,error=false){$('status').textContent=s;$('status').classList.toggle('error',error)}



let prepared=null;
function updateSourceInfo(){
 const p=prepared||preparePaste('', $('paste-box').value);
 $('source-info').textContent=(p.mode==='HTML'?'Formatação HTML reconhecida':'Texto com espaços preservados')+' · '+p.count+' acordes identificados';
}
function convertSource(){
 if(!allowed)return;
 try{
 const p=prepared||preparePaste('', $('paste-box').value);
 if(!p.display.trim())throw Error('Cole uma cifra no campo original.');
 if($('editor').value!==original&&$('editor').value&&!confirm('Substituir o resultado que foi editado?'))return;
 original=convertPrepared(p);$('editor').value=original;render();updateSourceInfo();
 status('Cifra convertida. Confira o alinhamento antes de copiar.');
 }catch(error){status(error.message,true)}
}
$('paste-box').addEventListener('paste',event=>{
 if(!allowed||!event.clipboardData)return;
 const html=event.clipboardData.getData('text/html'),text=event.clipboardData.getData('text/plain');
 if(!html&&!text)return;
 event.preventDefault();
 try{
 const p=preparePaste(html,text);
 if(!p.display.trim())throw Error('A área de transferência não contém texto de cifra.');
 prepared=p;$('paste-box').value=p.display;updateSourceInfo();status('Cifra colada. Confira os acordes e clique em Converter.');
 }catch(error){prepared=null;$('paste-box').value=text;updateSourceInfo();status('O HTML não pôde ser interpretado. O texto original foi preservado.',true)}
});
$('paste-box').addEventListener('input',()=>{prepared=null;updateSourceInfo()});
$('manual-convert').onclick=convertSource;
$('clear-source').onclick=()=>{if(!allowed)return;if($('paste-box').value&&!confirm('Limpar a cifra original?'))return;prepared=null;$('paste-box').value='';$('source-info').textContent='';status('Campo original limpo.');$('paste-box').focus()};

let copiedValue=null,copyTimer=null;
function copyFeedback(state,message=''){
 clearTimeout(copyTimer);const btn=$('copy');
 btn.classList.toggle('copied',state==='success');
 btn.querySelector('i').className=state==='success'?'ph ph-check-circle':'ph ph-copy';
 $('copy-label').textContent=state==='success'?'Copiado!':'Copiar cifra';
 const feedback=$('copy-feedback');feedback.textContent=message;
 feedback.dataset.state=state;feedback.hidden=!message;
 if(state==='success')copyTimer=setTimeout(()=>copyFeedback(''),3500);
}
function render(){
 const value=$('editor').value,preview=$('preview');preview.replaceChildren();
 if(copiedValue!==value){copiedValue=null;copyFeedback('')}
 let count=0;
 if(value){
  for(const line of previewLines(value)){
   count+=line.count;
   const row=document.createElement('div');row.className='score-line '+line.kind;
   if(line.kind==='blank')row.setAttribute('aria-hidden','true');
   else if(line.kind==='plain')row.textContent=line.text;
   else if(line.kind==='instrumental'){
    for(const part of line.parts){const span=document.createElement('span');span.className=part.type==='chord'?'chord':'score-text';span.textContent=part.text;row.append(span)}
   }else{
    for(const cell of line.cells){
     const column=document.createElement('span');column.className='score-cell';
     const chord=document.createElement('span');chord.className='chord score-chord';chord.textContent=cell.chord;
     const lyric=document.createElement('span');lyric.className='score-lyric';lyric.textContent=cell.lyric;
     column.append(chord,lyric);row.append(column);
    }
   }
   preview.append(row);
  }
 }
 $('count').textContent=count+' acordes';$('copy').disabled=!value.trim();$('txt').disabled=!value.trim();$('undo').disabled=!original||original===value;
}
$('editor').oninput=render;$('undo').onclick=()=>{if(allowed&&confirm('Restaurar a cifra importada e descartar edições?')){$('editor').value=original;render()}};$('clear').onclick=()=>{if(allowed&&(!$('editor').value||confirm('Limpar a cifra atual?'))){$('editor').value='';original='';render();status('Editor limpo.')}};

$('copy').onclick=async()=>{
 if(!allowed)return;
 const value=$('editor').value;if(!value.trim())return;
 try{
  if(!navigator.clipboard?.writeText)throw Error('Clipboard API indisponível');
  await navigator.clipboard.writeText(value);
 }catch{
  const editor=$('editor');editor.focus();editor.select();
  let ok=false;try{ok=document.execCommand('copy')}catch{}
  if(!ok){copyFeedback('error','Texto selecionado. Use Ctrl+C ou a opção Copiar do celular.');return}
 }
 if(!allowed||$('editor').value!==value)return;
 copiedValue=value;copyFeedback('success','Cifra copiada para a área de transferência.');
};
function save(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500)}
$('txt').onclick=()=>{if(allowed)save(new Blob([$('editor').value],{type:'text/plain;charset=utf-8'}),'cifra-ipcvt.txt')};
render();
startAuth();

import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
import {localizeSource} from './scripts/i18n-source.mjs';

const apiTarget=process.env.ICLUSTERS_DEV_API_URL||process.env.HOMECLOUD_DEV_API_URL||'http://127.0.0.1:6000';

export default defineConfig({
 // noVNC checks browser video support when its optional console chunk loads.
 esbuild:{supported:{'top-level-await':true}},
 resolve:{alias:{'@iclusters/i18n':fileURLToPath(new URL('./src/i18n',import.meta.url))}},
 optimizeDeps:{exclude:['@iclusters/i18n/jsx-runtime','@iclusters/i18n/jsx-dev-runtime']},
 plugins:[{name:'serve-icons-on-demand',apply:'build',enforce:'pre',transform(code,id){
  if(!id.endsWith('/bundled-icon-images.ts'))return;
  return code.replace(/"([a-z0-9]+)":"data:image\/png;base64,([A-Za-z0-9+/=]+)"/g,(_match,key,png)=>{
   const ref=this.emitFile({type:'asset',name:key+'.png',source:Buffer.from(png,'base64')});
   return JSON.stringify(key)+':import.meta.ROLLUP_FILE_URL_'+ref;
  });
 }},{name:'protect-resource-copy',enforce:'pre',transform:localizeSource,
  // Keep the JSX runtime and application on the same live locale store.
  configResolved(config){config.optimizeDeps.include=(config.optimizeDeps.include||[]).filter(id=>!id.startsWith('@iclusters/i18n/'))}
 },react({jsxImportSource:'@iclusters/i18n'})],
 // Framework code changes far less often than the app, so separate chunks stay cached across releases.
 build:{rollupOptions:{output:{manualChunks(id){
  if(id.endsWith('/bundled-icon-images.ts'))return 'system-icons';
  if(/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id))return 'react-vendor';
  if(/[\\/]node_modules[\\/](react-router|react-router-dom)[\\/]/.test(id))return 'router-vendor';
 }}}},
 server:{proxy:{
  '^/api/(?:cluster-profiles/[^/]+/api/)?proxmox/console/':{target:apiTarget,ws:true},
  '/api':{target:apiTarget,changeOrigin:true}
 }}
});

import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {Search} from 'lucide-react';
import {useApi} from '../hooks';
import {guestLocation,nodeLocation,serviceLocation} from '../resource-links';

export default function ResourceSearch({value,setValue}:{value:string;setValue:(text:string)=>void}){
  const field=useRef<HTMLInputElement>(null);
  const [focused,setFocused]=useState(false);
  const query=value.trim().toLowerCase();
  const open=focused && !!query;
  const {data,error}=useApi<any>(open?'/dashboard':null,null,0);
  useEffect(()=>{
    const focus=(event:KeyboardEvent)=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'&&field.current?.offsetWidth){
        event.preventDefault();
        field.current.focus();
        field.current.select();
      }
    };
    window.addEventListener('keydown',focus);
    return ()=>window.removeEventListener('keydown',focus);
  },[]);
  const results=open&&data?[
    ...(data.nodes??[]).map((n:any)=>[n.name,nodeLocation(n.name)]),
    ...(data.guests??[]).map((g:any)=>[g.name+' · '+g.id,guestLocation(g.type,g.node,g.id)]),
    ...(data.resources??[]).map((r:any)=>[r.name+' · '+r.host,serviceLocation(r)])
  ].filter(([name])=>String(name).toLowerCase().includes(query)).slice(0,7):[];
  return <div className="dash-search" onFocus={()=>setFocused(true)}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setFocused(false)}}
    onKeyDown={e=>{if(e.key==='Escape'){setValue('');field.current?.focus()}}}>
    <Search size={16}/>
    <input type="search" ref={field} value={value} maxLength={200}
      onChange={e=>setValue(e.target.value)} aria-label="Search resources"
      placeholder="Search nodes, VMs, containers, services…"/>
    <kbd>Ctrl + K</kbd>
    {open&&<div>{results.length?results.map(([label,to],i)=>
      <Link key={i} to={to} onClick={()=>setValue('')}>{label}</Link>
    ):error||(!data?'Loading infrastructure':'No matching infrastructure resources')}</div>}
  </div>;
}

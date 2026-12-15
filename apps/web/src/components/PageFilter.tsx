import {createContext,useContext,useEffect,useRef} from 'react';

export const PageQuery=createContext<{text:string;setValue:(text:string)=>void}|null>(null);

// Programmatic filters (a DNS address or a linked container) must stay visible.
export function useFilterInput(fallback:(text:string)=>void){
  return useContext(PageQuery)?.setValue??fallback;
}

// Keep each view's pagination and filtering logic local. Standalone views
// without the application header supply their own field.
export default function PageFilter({label,value,onFilter}:{
  label:string; value:string; onFilter:(text:string)=>void;
}){
  const query=useContext(PageQuery)?.text;
  const filter=useRef(onFilter);
  filter.current=onFilter;
  useEffect(()=>{
    if(query!==undefined)filter.current(query);
  },[query]);
  if(query!==undefined)return null;
  return <input type="search" aria-label={label} value={value}
    onChange={e=>onFilter(e.target.value)} onInput={e=>onFilter(e.currentTarget.value)}/>;
}

import { ChevronDown, Plus } from 'lucide-react';

export function ResponsiveFormSection({title,description,children,className=''}:{title:string;description?:string;children:React.ReactNode;className?:string}){
 return <details className={`mobile-disclosure card mb-4 ${className}`}>
   <summary className="mobile-disclosure-summary">
     <span className="flex min-w-0 items-center gap-2"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-700"><Plus size={14}/></span><span className="text-sm font-bold text-slate-950">{title}</span></span>
     <ChevronDown className="disclosure-chevron shrink-0 text-slate-400" size={16}/>
   </summary>
   <div className="border-t border-slate-200 p-4">{description&&<p className="mb-3 text-xs text-slate-500">{description}</p>}{children}</div>
 </details>;
}

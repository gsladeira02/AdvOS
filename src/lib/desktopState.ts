export type Bounds = { x:number; y:number; width:number; height:number };
export type Viewport = { width:number; height:number };
export const MENU_HEIGHT=34;
export const DOCK_SPACE=82;
export const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(Math.max(min,max),n));
export function fitBounds(bounds:Bounds, viewport:Viewport):Bounds {
  const availableHeight=Math.max(1,viewport.height-MENU_HEIGHT-DOCK_SPACE);
  const width=clamp(bounds.width,Math.min(360,viewport.width),viewport.width);
  const height=clamp(bounds.height,Math.min(260,availableHeight),availableHeight);
  return {width,height,x:clamp(bounds.x,0,viewport.width-width),y:clamp(bounds.y,MENU_HEIGHT,viewport.height-DOCK_SPACE-height)};
}
export function resizeBounds(bounds:Bounds, edge:string, dx:number, dy:number, viewport:Viewport):Bounds {
  let {x,y,width,height}=bounds;
  const minW=Math.min(360,viewport.width),minH=Math.min(260,Math.max(1,viewport.height-MENU_HEIGHT-DOCK_SPACE));
  if(edge.includes('e'))width=clamp(width+dx,minW,viewport.width-x);
  if(edge.includes('s'))height=clamp(height+dy,minH,viewport.height-DOCK_SPACE-y);
  if(edge.includes('w')){width=clamp(width-dx,minW,x+width);x=bounds.x+bounds.width-width;}
  if(edge.includes('n')){height=clamp(height-dy,minH,y+height-MENU_HEIGHT);y=bounds.y+bounds.height-height;}
  return fitBounds({x,y,width,height},viewport);
}
export function restoreDock(saved:unknown, allowed:string[], defaults:string[]):string[]{
  return Array.isArray(saved)?Array.from(new Set(saved.filter((id):id is string=>typeof id==='string'&&allowed.includes(id)))):defaults.filter(id=>allowed.includes(id));
}
export function moveFavorite(dock:string[],id:string,target:string):string[]{
  if(id===target||!dock.includes(id)||!dock.includes(target))return dock;
  const next=dock.filter(x=>x!==id);next.splice(dock.indexOf(target),0,id);return next;
}
export function brasiliaClock(date:Date):string {
  return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',weekday:'short',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);
}

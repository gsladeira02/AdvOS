export type MetaTemplateAvailability={active?:boolean;meta_template_name?:string|null;meta_sync_status?:string|null;meta_sync_ready?:boolean|null};
export function templateAvailable(template:MetaTemplateAvailability){
 return template.active!==false&&(!template.meta_template_name||((!template.meta_sync_status||template.meta_sync_status==='APPROVED')&&template.meta_sync_ready!==false));
}

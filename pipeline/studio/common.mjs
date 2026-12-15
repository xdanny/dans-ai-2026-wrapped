export const $=q=>document.querySelector(q);
export const $$=q=>Array.from(document.querySelectorAll(q));
export function el(tag,text,cls){
    const node=document.createElement(tag);
    if(text!==undefined&&text!==null)node.textContent=String(text);
    if(cls)node.className=cls;
    return node;
}
export async function json(url){
    const response=await fetch(url);
    if(!response.ok)throw new Error("Cannot read "+url);
    return response.json();
}
export async function plain(url){
    const response=await fetch(url);
    if(!response.ok)throw new Error("Cannot read "+url);
    return response.text();
}
export const names={standard:"Standard skills",general:"General checklist",trace:"From traces"};
export const short={standard:"Standard",general:"General",trace:"From traces"};
export const colors={standard:"#506f62",general:"#aa6333",trace:"#066960"};
export const conditions=Object.keys(names);
export const months="Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export function title(slot){
    const [service,year,month]=slot.dataset.split("-");
    return (service==="green"?"Green":"Yellow")+" · "+months[Number(month)-1]+" "+year+" · Run "+slot.rep;
}
export function pct(v){
    return v==null?"—":Number(v).toFixed(1).replace(/\.0$/,"")+"%";
}
export const fmt=n=>n==null?"—":Number(n).toLocaleString("en-US");
export function sign(n){
    if(n===null||n===undefined)return "—";
    return (n>0?"+":n<0?"−":"")+Math.abs(n).toFixed(1).replace(/\.0$/,"");
}
export function duration(seconds){
    if(seconds==null)return "—";
    const n=Math.round(seconds);
    return n>=60?Math.floor(n/60)+"m "+String(n%60).padStart(2,"0")+"s":n+"s";
}
export function table(head,rows,label,firstColumn=true){
    const div=el("div",null,"scroll"),table=el("table"),tr=table.createTHead().insertRow();
    table.setAttribute("aria-label",label);
    for(const text of head){const th=el("th",text);th.scope="col";tr.append(th)}
    const body=table.createTBody();
    for(const row of rows){
        const tr=body.insertRow();
        for(const [i,cell] of row.entries()){
            const c=el(i===0&&firstColumn?"th":"td");
            if(i===0&&firstColumn)c.scope="row";
            if(cell instanceof Node)c.append(cell);else c.textContent=cell??"—";
            tr.append(c);
        }
    }
    div.append(table);return div;
}
export function link(text,url,cls=""){
    const a=el("a",text,cls);a.href=url;return a;
}
export function pressed(nodes,active){
    for(const b of nodes)b.setAttribute("aria-pressed",String(b===active));
}
export function tokens(parent,line){
    for(const part of line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)){
        if(part.startsWith("**"))parent.append(el("strong",part.slice(2,-2)));
        else if(part.startsWith("\x60"))parent.append(el("code",part.slice(1,-1)));
        else parent.append(document.createTextNode(part));
    }
}
export const root="../study/";
export const bundle=root+"results/";
export const teaching=root+"teaching/";
export const runFolder=teaching+"traces/";
export const mapPath=teaching+"taxi-data-product-delivery/assets/evidence-map.json";
export const skillLabels=["Profile the inputs","Classify each trip once","Account for every trip ID","Check dbt’s results","Compare exports with the database","Recalculate from source","Run the exact analyst queries","Recover from the command-line error","Verify the input files"];
export const stepIndex=[1,2,2,3,4,4,5,5,5];
export function traceLink(options){
    return "traces.html#"+new URLSearchParams(options);
}

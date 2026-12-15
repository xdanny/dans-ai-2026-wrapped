import { questions, run } from "./duck.mjs";
const $=q=>document.querySelector(q);
const el=(name,value,cls="")=>{const n=document.createElement(name);n.textContent=value;n.className=cls;return n};
const qs={
    quarantine_reasons:["Which rules kept five rides out of the facts table?",["Reason","Trips"]],
    busiest_pickup_hours:["Which pickup zones and hours had the most trips, with revenue breaking ties?",["Zone","Hour","Trips","Revenue"]],
    slowest_daily_routes:["Which daily routes took longest on average, counting routes with at least two trips?",["Day","Pickup","Drop-off","Trips","Minutes"]]
};
const labels={
    invalid_duration:"Invalid duration",
    negative_distance:"Negative distance",
    negative_fare:"Negative fare",
    unknown_pickup_zone:"Unknown pickup zone",
    unknown_dropoff_zone:"Unknown drop-off zone"
};
function format(value,column){
    if(column==="reason")return labels[value]||value;
    if(column==="pickup_hour")return String(value).padStart(2,"0")+":00";
    if(column==="total_revenue")return "$"+value.toFixed(2);
    return value;
}
function renderTable(name,answer){
    const table=el("table","");
    table.setAttribute("aria-label",qs[name][0]);
    const head=table.createTHead().insertRow(),body=table.createTBody();
    const numeric=answer.columns.map(c=>/^(?:pickup_hour|trip_count|row_count|total_revenue|avg_trip_minutes)$/.test(c));
    qs[name][1].forEach((label,i)=>{
        const h=el("th",label,numeric[i]?"num":"");h.scope="col";head.append(h);
    });
    for(const row of answer.rows){
        const tr=body.insertRow();
        row.forEach((v,i)=>tr.append(el("td",format(v,answer.columns[i]),numeric[i]?"num":"")));
    }
    $("#table").replaceChildren(table);
}
const captions=[
["Check the staged files","Qwen lists the files and reads the record of what it received."],
["Read the analyst brief","The contract specifies how to split trips, which tables to build and the exact questions to run."],
["Check the local tools","Qwen looks for project instructions, source files and the tools it can use."],
["A flag the wrapper doesn’t support","The local DuckDB command accepts a database and SQL. It rejects the extra read-only flag."],
["Read the setup notes","The project describes a small local Python environment."],
["Inspect the inputs","The manifest identifies the 1,000-trip fixture and its seven zones."],
["Ask for the schema","A simpler DuckDB invocation returns column names and data types."],
["Sample the records","The first rows show the trip IDs, dates, locations and amounts."],
["A reserved word breaks the query","DuckDB rejects rows as an unquoted column alias."],
["Use an explicit name","Renaming the count to row_count lets Qwen inspect the inputs."],
["Write the project","Qwen creates the configuration, transformations, tests and a zone seed."],
["An offline extension fails","The connection check tries to load an extension while the workspace is offline."],
["Identify the executable","Qwen looks up the tools supplied by the runner."],
["Read the tool manifest","This project uses small wrappers around DuckDB and dbt."],
["A second unsupported flag","The command wrapper also rejects the unsigned option."],
["Use the built-in reader","Qwen removes the extension configuration and repeats the connection check."],
["The input is one folder away","The first dbt build looks for ../input/taxi_trips.parquet. The file is in input/. Everything downstream of that model stops."],
["The models work. Two tests still fail.","Qwen fixes the input path. Now dbt gets through the models, but two accounting tests select * without a FROM clause. DuckDB rejects both."],
["Read the compiled tests","The generated SQL shows why DuckDB cannot evaluate the two assertions."],
["Make a failure return one row","Qwen rewrites the checks to return a row only when counts disagree. All 35 dbt results now pass, including the 27 data tests."],
["Publish five Parquet files","The checks passed, so Qwen exports each of the five serving tables."],
["Answer the analysts’ questions","The SQL produces ten peak hours, ten slow routes and four reasons for rejecting trips."],
["A check of the checker fails","The local assertion expects the wrong status labels. dbt reports success for models and pass for tests."],
["Confirm the starting files","The project compares all 24 staged files with the input receipt."],
["Accept both dbt statuses","The corrected assertion finds 35 successful results and zero failures."],
["Start with fresh reads","Qwen checks the three queries again and reopens every Parquet export."],
["One last integrity check","All 24 staged files still match. The outside verifier and independent rebuild follow submission."]
];
function timeline(attempt){
    if(attempt.events.length!==captions.length || attempt.events.filter(e=>e.exit!==0).length!==7)
        throw new Error("The recorded build changed. Review the timeline.");
    const rail=$("#rail"),shortcuts=[...document.querySelectorAll("#steps button")];
    function focus(index){
        const e=attempt.events[index];
        const [title,copy]=captions[index];
        [...rail.children].forEach((button,i)=>button.setAttribute("aria-pressed",String(index===i)));
        shortcuts.forEach(b=>b.setAttribute("aria-pressed",String(e.line===Number(b.dataset.line))));
        $("#event").replaceChildren(el("span","Command "+(index+1)+" of 27   ·   Line "+e.line+"   ·   Exit "+e.exit,"cap"),
            el("h3",title),el("p",copy,"copy"));
        $("#raw pre").textContent=e.command;
        $("#raw pre:last-child").textContent=e.output||"No output retained.";
        for(const node of document.querySelectorAll("#raw pre")) node.scrollTop=0;
    }
    attempt.events.forEach((e,i)=>{
        const b=el("button",i+1,e.exit?"fail":"");
        b.title="Command "+(i+1)+". "+captions[i][0]+". Exit "+e.exit;
        b.setAttribute("aria-label",b.title);
        b.onclick=()=>focus(i);
        b.onkeydown=ev=>{
            if(ev.key!=="ArrowLeft"&&ev.key!=="ArrowRight")return;
            ev.preventDefault();
            const j=(i+(ev.key==="ArrowLeft"?26:1))%27;
            rail.children[j].focus();focus(j);
        };
        rail.append(b);
    });
    for(const b of shortcuts)b.onclick=()=>focus(attempt.events.findIndex(e=>e.line===Number(b.dataset.line)));
    focus(16);
    const file=$("#file");
    for(const key of Object.keys(attempt.files))file.add(new Option(key,key));
    file.value="models/marts/trip_facts.sql";
    file.onchange=()=>{$("#code pre").textContent=attempt.files[file.value];$("#code pre").scrollTop=0};
    file.onchange();
}
async function loadPilot(){
    const resp=await fetch("../study/pilot/actions.json");
    if(!resp.ok)throw Error("The December recording is missing.");
    const data=await resp.json();
    const attempt=data.attempts[0], saved=attempt.submitted.queries;
    timeline(attempt);
    const state=$("#status"),runButton=$("#run"),buttons=[...document.querySelectorAll("#questions button")];
    let selected="quarantine_reasons",sql;
    const reruns=new Map();
    function select(name){
        selected=name;
        buttons.forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.id===name)));
        const current=reruns.get(name);
        $("#prompt").textContent=qs[name][0];
        renderTable(name,current||saved[name]);
        $("#query pre").textContent=sql?.get(name)||"SQL not available";
        state.textContent=current?"DuckDB "+current.engine+" · All "+current.rows.length+" rows match the recorded answer.":"Saved result · "+saved[name].rowCount+" rows";
    }
    for(const b of buttons)b.onclick=()=>select(b.dataset.id);
    select(selected);
    try {
        sql=await questions();
        if(sql.size!==3)throw new Error("Unexpected SQL");
    } catch {
        $("#product").textContent="Open this page via HTTPS or the local lab to verify the SQL and run DuckDB.";
        return;
    }
    select(selected);
    runButton.disabled=false;
    runButton.onclick=async()=>{
        for(const b of [...buttons,runButton])b.disabled=true;
        state.textContent="Opening the checked database in this browser…";
        try {
            const answer=await run(selected);
            if(!["columns","rows"].every(k=>JSON.stringify(answer[k])===JSON.stringify(saved[selected][k])))
                throw new Error("Mismatch");
            reruns.set(selected,answer);
            select(selected);
        } catch(e) {
            state.textContent=e.message==="Mismatch"?"The live answer differs from the saved one. Showing the saved rows.":"DuckDB couldn’t run here. The recorded result is still available.";
            console.error(e);
        }finally{
            for(const b of [...buttons,runButton])b.disabled=false;
        }
    };
}
loadPilot().catch(err=>{$("#status").textContent=err.message;console.error(err)});

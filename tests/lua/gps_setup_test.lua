local real_print = print
local function run(inputs, files, wireless, is_turtle, fix, linked, arguments, layout, ui)
    local saved = {}
    for _,key in ipairs({'print','write','read','fs','peripheral','turtle','gps','shell','http','textutils','term','colors'})do saved[key]=_G[key] end
    local appearance={clears=0,inks={},masks={}}
    if ui then
        colors={white=1,black=32768,blue=2048,cyan=512,gray=128,lightGray=256,lime=32,red=16384,yellow=16}
        appearance.text,appearance.background=16,128
        term={getSize=function()return ui.width or 51,19 end,isColor=function()return ui.color end,
            getTextColor=function()return appearance.text end,getBackgroundColor=function()return appearance.background end,
            setTextColor=function(v)appearance.text=v;appearance.inks[v]=true end,setBackgroundColor=function(v)appearance.background=v end,
            clear=function()appearance.clears=appearance.clears+1 end,setCursorPos=function()end}
    end
    local previous_id=os.getComputerID
    os.getComputerID=function()return 12 end
    textutils={serializeJSON=function(value)if value.key then assert(value.device_type=='gps' and value.key=='one-time');return 'request' end;return 'saved:'..value.credential end,
        unserializeJSON=function(raw)if raw=='layout' then return layout end;return{credential='private-credential',device_id=9}end}
    local posts=0
    http={get=function()return{getResponseCode=function()return 200 end,readAll=function()return'return true'end,close=function()end}end,
        post=function(url,body)posts=posts+1;assert(url=='http://fixture/api/v1/auth/device/enroll' and body=='request');return{getResponseCode=function()return 200 end,readAll=function()return layout and posts==1 and 'layout' or 'identity'end,close=function()end}end}
    local output,started,writes = {},{},0
    print=function(text)output[#output+1]=tostring(text or '')end
    write=function()end
    read=function(mask)appearance.masks[#appearance.masks+1]=mask or '';assert(#inputs>0,'Unexpected prompt');return table.remove(inputs,1)end
    peripheral={find=function(_,filter)local m={isWireless=function()return wireless end};if filter('left',m)then return m end end}
    turtle=is_turtle and {} or nil
    gps={locate=function()if fix then return 1,64,-3 end end}
    shell={run=function(path)started[#started+1]=path;return true end}
    fs={exists=function(path)return files[path]~=nil end,
        open=function(path)local content='';return{write=function(value)content=content..value end,close=function()files[path]=content;writes=writes+1 end}end,
        move=function(from,to)assert(not files[to]);files[to]=files[from];files[from]=nil end}
    local ok,reason=pcall(assert(loadfile('computers/installer/gps-setup.lua')),table.unpack(arguments or {}))
    for _,key in ipairs({'print','write','read','fs','peripheral','turtle','gps','shell','http','textutils','term','colors'})do _G[key]=saved[key] end
    os.getComputerID=previous_id
    assert(ok,reason)
    return table.concat(output,'\n'),started,writes,appearance
end
local files={}
local out,started=run({'1','invalid','10','64','20','y','n','y','y'},files,true,false)
assert(files['/gps-host.lua']:find('"10", "64", "20"',1,true))
assert(files['/startup.lua']=='shell.run("/gps-host.lua")\n' and started[1]=='/gps-host.lua')
assert(out:find('whole-number',1,true),'Invalid coordinates must be retried')
files={['/startup.lua']='existing controller',['/position.json']='position',['/credentials.json']='secret'}
run({'1','-10','64','20','y','n','y','n'},files,true,false)
assert(files['/startup.lua']=='existing controller' and files['/position.json']=='position' and files['/credentials.json']=='secret')
files={['/gps-host.lua']='existing host'}
out,started=run({'1','10','64','20','y','n'},files,true,false)
assert(files['/gps-host.lua']=='existing host' and #started==0)
files={};out=run({'1','q'},files,true,false);assert(next(files)==nil)
files={};out=run({'1'},files,false,false);assert(next(files)==nil and out:find('No wireless modem',1,true))
files={};out=run({'1'},files,true,true);assert(next(files)==nil and out:find('Host setup refused',1,true))
files={};out=run({'2'},files,true,true,true);assert(next(files)==nil and out:find('GPS position:',1,true))
files={};out=run({'2'},files,true,true,false);assert(next(files)==nil and out:find('No fix.',1,true))
files={};out=run({'1','10','64','20','y','y','http://fixture','one-time','y','n'},files,true,false,nil,true)
assert(files['/gps-host.json']=='saved:private-credential' and files['/gps-agent.lua']=='return true' and files['/gps-host.lua']:find('/gps-agent.lua',1,true))
assert(not out:find('private-credential',1,true) and not out:find('one-time',1,true),'Credentials must never be printed')
for role,coordinates in pairs({center='"100", "70", "100"',east='"108", "70", "100"',south='"100", "70", "108"',above='"100", "78", "100"'})do
    files={};run({'1','y','n','n','n'},files,true,false,nil,false,{'http://fixture','100','70','100',role})
    assert(files['/gps-host.lua']:find(coordinates,1,true),'Center-based role coordinates must be inferred')
end
files={};run({'1'},files,true,false,nil,false,{'http://fixture','30000000','70','100','east'});assert(next(files)==nil,'Out-of-bounds inferred positions must not write files')
files={};out,started=run({'y','one-time'},files,true,false,nil,true,{'http://fixture','100','70','100','east','guided'})
assert(files['/gps-host.json']=='saved:private-credential' and files['/startup.lua'] and started[1]=='/gps-host.lua','Guided setup needs only position confirmation and a hidden key')
files={};out,started=run({'one-time','100','70','100','y'},files,true,false,nil,true,{'http://fixture','session'},{role='center',rotation=90})
assert(files['/gps-host.json'] and started[1]=='/gps-host.lua','Session center asks coordinates after hidden key')
files={};out,started=run({'one-time','y'},files,true,false,nil,true,{'http://fixture','session'},{role='east',rotation=90,center={x=100,y=70,z=100},position={x=100,y=70,z=108}})
assert(files['/gps-host.json'] and out:find('100 70 108',1,true),'Session outer host retrieves rotated coordinates without prompting')
files={['/startup.lua']='existing startup'};local appearance
out,started,_,appearance=run({'one-time','100','70','100','y'},files,true,false,nil,true,{'http://fixture','session'},{role='center',rotation=0,setup_id=string.rep('a',32),revision=0},{color=true})
assert(appearance.clears==4 and appearance.inks[512] and appearance.inks[32],'Color terminals show four styled stages and success colors')
assert(appearance.text==16 and appearance.background==128,'Original terminal colors are restored')
assert(appearance.masks[1]=='*' and not out:find('one-time',1,true),'Styled prompts still mask keys')
assert(out:find('Broadcasting starts only after',1,true))
assert(out:find('Existing startup preserved',assert(out:find('STEP 4 / 4',1,true)),true) and files['/startup.lua']=='existing startup','Final screen must retain the existing-startup warning')
files={};out,started,_,appearance=run({'1','q'},files,true,false,nil,false,nil,nil,{color=false,width=26})
assert(appearance.clears==2 and not appearance.inks[512] and appearance.text==16 and appearance.background==128,'Small monochrome terminals keep numbered guidance and restore colors on cancel')
files={};out,started,_,appearance=run({'1'},files,false,false,nil,false,nil,nil,{color=true})
assert(appearance.inks[16384] and appearance.text==16 and appearance.background==128,'Errors are red and restore the previous terminal')
real_print('GPS wizard passed: validated coordinates, safe files/startup, cancellation, modems, terminal sessions, styled stages, monochrome fallback and hidden keys')

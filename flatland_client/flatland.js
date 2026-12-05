
const surface = document.getElementById( "testSurface" );
const app = document.getElementById( "AppContainer" );

//import {JSOX} from "jsox" 
//import {popups,Popup} from "@d3x0r/popups"
import {JSOX} from "/node_modules/jsox/lib/jsox.mjs"
import {popups,Popup} from "/node_modules/@d3x0r/popups2/bundles/all.js"
import {ObjectStorage} from "/node_modules/@d3x0r/object-storage/object-storage-remote.mjs"
//import {workerInterface}  from "/node_modules/@d3x0r/socket-service/swc.js";

import {gridSpacing} from './grid.mjs';
import {VisibilityViewer} from './visibility-view.mjs';
import {PortalViewer} from './portal-view.mjs';
import {classes,Vector} from "./flatland.classes.mjs"
const parser =  JSOX.begin(processMessage);
classes.setDecoders( JSOX );

var requiredImages = [];
var maxRequired = 0; // countdown to dispatch next init after all requested images load

const localStorage = window.localStorage || { getItem(a){ return undefined;} };

const l = {
	world : null,
	visibility : null,
	portal : null,
	bots : null,
	worldName : null, // name of the world open in the editor (World itself has none)
	canvas : null,
	scale : 0.05, 
	ws : null, // active connection to server.
	worldCtx : null, // world editor default context
	refresh : false,
	xOfs : 0,
	yOfs : 0,
	w : 0,
	h : 0,
	cursor : newImage( "cursor.png" ).then( img=>{
		l.cursor = img;
		l.cursorNot = processImage( img );
		return img;
	}),
	cursorNot : null,
	cursorSpot : {x:5, y:5},
	storage : null,
	root : null,
	login : null,
};

//import {connection,Alert,openSocket} from "/login/webSocketClient.js";
//import loginServer from "/internal/loginServer";
//const loginInterface = ( ("https://"+loginServer.loginRemote+":"+loginServer.loginRemotePort) || "https://d3x0r.org:8089" ) + "/login/webSocketClient.js";

import {requestService,firstConnect} from "/node_modules/@d3x0r/user-database-remote/requestService.js"  // reverse call openSocket
requestService( "d3x0r.org", "flatland", (token)=>{
	console.log( "token:", token );
	return openGameSocket( token )
})


function openGameSocket( token ) {
	l.login = token;
	debugger;
	const uid = token.name;
	const key = token.svc.key[0];
	// this COULD use workerInterface to create the socket instead...

	const ws = new WebSocket((location.protocol==="http:"?"ws://":"wss://")+location.host+"/"+token.svc.key[0], "Flatland");

	//var ws = new WebSocket((location.protocol==="http:"?"ws://":"wss://")+location.host+"/", "Flatland");
	const oldSend = ws.send.bind( ws);
	ws.send = function(Msg) {
		if( "object" === typeof Msg ) Msg= JSOX.stringify( Msg );
		oldSend( Msg );
	}

	
	ws.onopen = function() {
		// Web Socket is connected. You can send data by send() method.
		//ws.send("message to send"); 
		l.ws = ws;

		console.log( "What if login should have given a token..." );
		
		l.ws.send( `{op:worlds,user:${JSOX.stringify(uid)},key:${JSOX.stringify(key)}}` );
		//l.ws.send( '{op:worlds}' );
	};
	ws.onmessage = function (evt) { 				
		parser.write( evt.data );
		dispatchChanges();
	};
	ws.onclose = function() { 
		l.bots?.dispose(); l.bots=null;
		l.portal?.dispose(); l.portal=null;
		l.visibility?.dispose(); l.visibility=null;
		l.ws = null;
		setTimeout( ()=>openGameSocket( token ), 5000 ); // 5 second delay.
		if( l.editor ) {
			l.editor.remove();
			l.editor = null;
			l.canvas = null;
			l.worldName = null;
		}
		// websocket is closed.
	};
	l.storage = new ObjectStorage( ws );
}

//----------- World Selector ------------------------------

function selectWorld( worldList ){
	const selector = new popups.create( "Select World", app );
	const rows = [];

	selector.addWorld = addWorld;
	selector.delWorld = delWorld;

	function delWorld( world ) {
		for( let row of rows ) {
			if( row.world.name === world.name ) {
				console.log( "Delete world?" );
				row.row.remove();
				break;
			}
		}
	}
	function addWorld( world ) {
		const row = document.createElement( "div" );
		rows.push( {row:row, world:world});
		row.style.display = "table-row";
		const name = document.createElement( "span" );
		name.textContent = world.name;
		name.style.display = "table-cell";
		row.appendChild( name );

		const delWorld = popups.makeButton( row, "X", ((world)=>()=>{
			//row.remove();
			//openGameSocket( l.login );
			//selector.deleteItem( row );
			l.ws.send( JSOX.stringify( {op:'deleteWorld', world:world, user:localStorage.getItem( "userId" ) || "AllowMe" } ) );
			//selector.hide();
		})(world) );
		delWorld.style.display = "table-cell";
		delWorld.style.float = "right";


		const open = popups.makeButton( row, "Open", ((world)=>()=>{
			// the revived World carries no name, so remember which one this is
			l.worldName = world.name;
			l.ws.send( JSOX.stringify( {op:'world', world:world } ) );
			selector.hide();
		})(world) );
		open.style.display = "table-cell";
		open.style.float = "right";

		selector.appendChild( row );

	}
	for( let world of worldList ) {
		addWorld( world );
	}

	{
		const row = document.createElement( "div" );
		const name = document.createElement( "span" );
		name.textContent = "New World";
		name.style.display = "table-cell";
		row.style.display = "table-row";
		row.appendChild( name );
		const open = popups.makeButton( row, "New", ()=>{
			selector.hide();
			const question = popups.simpleForm( "Enter new world name", "Name:", "My World", (val)=>{
				l.worldName=val;
				l.ws.send( JSOX.stringify( {op:'create', sub:"world", name:val } ) );
				question.remove();
				//selector.remove();
			}, ()=>{
			} );
			question.show();
		} );
		open.style.display = "table-cell";
		open.style.float = "right";
		selector.appendChild( row );
	}

	selector.show();
	return selector;
}

//------------------------------------------------------------------

const selectedHotSpot = "rgb(255,255,0)";
const wallOriginColor = "rgb(0,0,127)"

const unselectedSectorStroke = "rgb(128,45,25)";
const selectedSectorStroke = "rgb(0,127,0)";

const selectedWallStroke = "rgb(0,0,127)";
const unselectedWallStroke = "rgb(0,127,0)";

const selectedWallEndStroke = "rgb(0,127,0)";

const gridWhiteLine = "rgba(255,255,255,64)";

function DISPLAY_SCALE(x)  { return x /l.scale}
function DISPLAY_X(x)  { return DISPLAY_SCALE( x + l.xOfs )  }
function DISPLAY_Y(y)  { return DISPLAY_SCALE( y + l.yOfs ) }

function REAL_SCALE(x) { return x * l.scale;}
function REAL_X(x) { return REAL_SCALE(  x  )- l.xOfs}
function REAL_Y(y) { return REAL_SCALE(  y  )- l.yOfs}

const Near = (a,b,d )=>a&&b&&( Math.abs(a.x-b.x) < d && Math.abs(a.y-b.y) < d  && Math.abs(a.z - b.z ) < d )
const tmp = new Vector();

const editorState = {
	lockLineOrigin : false,
	lockCreate : false,
	lockSlope : false,
	gridLock : false,
	commandClick : false,
	lockDrag : false,
};

let mouse = {
	pos : new Vector()
	,rpos : new Vector()
	, set x(a) { return this.pos.x; }
	,set y(a) { return this.pos.y; }
	, drag:false
	, delxaccum : 0
	, delyaccum : 0

	, mouseLock : {
		to: "",  // text name of value
		drag: false, // is dragging
		near : null, // vector that is where this is
	}
	, CurSecOrigin : null
	, CurOrigin : null
	, CurSlope : null
	, CurEnds : [null,null]

	, CurSector : null // the current
	, priorCurrentSector : null // the last current known
	, CurSectors : [] // multiselect
	, CurWall:null
	, CurWalls : []
	//, 
	, flags : {
		bSectorOrigin : false,
		bOrigin : false,
		bSlope : false,
		bEndStart : false,
		bEndEnd : false,
		bLocked : false,
		bSelect : false,
		bMarkingMerge : false,
		bSectorList : false,
		bWwallList : false,
		bNormalMode : false,
	}

	, isNear(o,n) {
		const lock = mouse.mouseLock;
		if(lock.releasedAt) {
			if(Near(lock.releasedAt,o,REAL_SCALE(10))) return;
			lock.releasedAt = null;
		}
		if( lock.near ) {
			refreshHandle();
			if( lock.near ) {
				// Measure deliberate pointer travel, not motion of the remote handle.
				// A held drag never releases; mouse-up resets the travel anchor.
				if(!lock.drag && lock.anchor && Math.hypot(o.x-lock.anchor.x,o.y-lock.anchor.y)>REAL_SCALE(30)) {
					releaseHandle();lock.releasedAt=new Vector().set(o);
				}
				return;
			}
			lock.near = null; lock.to = ''; lock.anchor = null;
			lock.wallId = lock.sectorId = undefined;
		}
		const candidates = [];
		const radius = REAL_SCALE(10);
		function add(point,to,wall,sector) {
			if(!point) return;
			const distance = (point.x-o.x)**2+(point.y-o.y)**2;
			if(distance <= radius*radius) candidates.push({point,to,wall,sector,distance});
		}
		add(mouse.CurSector?.origin,'CurSecOrigin',null,mouse.CurSector);
		add(mouse.CurWall?.line.r.o,'CurOrigin',mouse.CurWall,mouse.CurWall?.sector);
		if(editorState.lockLineOrigin) add(mouse.CurWall?.to,'CurSlope',mouse.CurWall,mouse.CurWall?.sector);
		else if(mouse.CurWall) {
			const wall = mouse.CurWall;
			add(wall.from,'CurEnds[0]',wall,wall.sector);
			add(wall.to,'CurEnds[1]',wall,wall.sector);
		}
		// Only the selected wall supplies endpoints; proximity does not change ownership.
		candidates.sort((a,b)=>Math.abs(a.distance-b.distance)>1e-10 ? a.distance-b.distance
			: Number(b.wall === mouse.CurWall)-Number(a.wall === mouse.CurWall)
			|| (a.wall?.id ?? -1)-(b.wall?.id ?? -1) || a.to.localeCompare(b.to));
		const selected = candidates[0];
		if(!selected) return;
		lock.near = selected.point; lock.to = selected.to;
		lock.anchor = new Vector().set(o); lock.del = 30;
		lock.wallId = selected.wall?.id; lock.sectorId = selected.sector?.id;
		if(selected.wall) { mouse.CurWall = selected.wall; mouse.CurWalls = [selected.wall]; }
		mouse.CurSector = selected.sector;
		mouse.CurSectors = selected.sector ? [selected.sector] : [];
	}

	, drawNear(o,n) {
		if( mouse.mouseLock && mouse.mouseLock.near ){
			tmp.sub( o, mouse.mouseLock.near );
			DrawLine( tmp, mouse.mouseLock.near,0,1.0, "rgb(255,255,255)" );
		}
	}

};


function DrawLine( d,o,from,to, c ){
	const ctx = l.worldCtx;
	ctx.beginPath();
	ctx.strokeStyle = c
	ctx.moveTo( DISPLAY_X( o.x + d.x * from), DISPLAY_Y( o.y + d.y * from) );
	ctx.lineTo( DISPLAY_X( o.x + d.x * to), DISPLAY_Y( o.y + d.y * to) );
	ctx.stroke();	
}
classes.setDrawLine(DrawLine);


function canvasRedraw() {
	refreshHandle();

	const ctx = l.worldCtx

	ctx.clearRect( 0, 0, l.w, l.h );
	DrawDisplayGrid();
//	ctx.


	mouse.CurSecOrigin = null;
	for( let sector of l.world.sectors ){
		if( !sector ) continue;
		const o = sector.origin;
		if( sector === mouse.CurSector ) {
			mouse.CurSecOrigin = o;

			ctx.font = "bold 30px serif";
			//ctx.fillText( ""+(mouse.CurWall && mouse.CurWall.id) + (mouse.CurWall && mouse.CurWall.line.id), DISPLAY_X( o.x ), DISPLAY_Y(o.y)-0 );
			triangle( o.x, o.y, ( mouse.mouseLock.near === mouse.CurSecOrigin )?selectedHotSpot:  selectedSectorStroke );
		}
		else {
			ctx.font = "30px serif";
			triangle( o.x, o.y,( mouse.mouseLock.near === mouse.CurSecOrigin )?selectedHotSpot: unselectedSectorStroke );
		}



		let start = sector.wall;
		let check = start;
		let prior = null;
		const priorend = [true];
		let pt = start.from;

		// draw the walls.
		do {
			ctx.beginPath();
			let selected = false;
			if( sector === mouse.CurSector ){
				if( check === mouse.CurWall ) {
					ctx.strokeStyle = selectedWallStroke;
				} else {
					ctx.strokeStyle = unselectedWallStroke;
				}
			} else if( sector === mouse.priorCurrentSector ){
				if( check === mouse.CurWall ) {
					ctx.strokeStyle = selectedWallStroke;
				} else {
					ctx.strokeStyle = unselectedWallStroke;
				}
			} else
				if( check === mouse.CurWall ) {
					ctx.strokeStyle = selectedWallStroke;
				} else
					ctx.strokeStyle = "rgb(0,0,0)"
			pt = check.from;
			ctx.moveTo( DISPLAY_X(  pt.x ), DISPLAY_Y( pt.y) );
			pt = check.to;
			ctx.lineTo( DISPLAY_X(  pt.x ), DISPLAY_Y( pt.y) );
			ctx.stroke();
			check = check.next(priorend);
		}while( check != start )
		// and go back to initial start point
		/*
		ctx.beginPath();
		if( sector === mouse.CurSector ){
			if( prior === mouse.CurWall )
				ctx.strokeStyle = selectedWallStroke;
			else
				ctx.strokeStyle = unselectedWallStroke;
		} else
			if( check === mouse.CurWall )
				ctx.strokeStyle = selectedWallStroke;
			else
				ctx.strokeStyle = "rgb(0,0,0)"
		ctx.moveTo( DISPLAY_X(  pt.x ), DISPLAY_Y( pt.y) );
		pt = start.from;
		ctx.lineTo( DISPLAY_X(  pt.x ), DISPLAY_Y( pt.y) );
		ctx.stroke();	
		*/


		// draw the icons on the walls
		pt = start.from;
		ctx.beginPath();
		ctx.strokeStyle = "rgb(0,0,0)"
		ctx.moveTo( DISPLAY_X(  pt.x ), DISPLAY_Y( pt.y) );
		do {
			if( check === mouse.CurWall ) {

				mouse.CurOrigin = check.line.r.o;
				mouse.CurSlope = check.line.ptTo;
				mouse.CurEnds[0] = check.from;
				mouse.CurEnds[1] = check.to;
				if( editorState.lockLineOrigin ){
					triangle( check.line.r.o.x, check.line.r.o.y, ( mouse.mouseLock.near === mouse.CurOrigin )?selectedHotSpot:wallOriginColor );
					const end = check.to;
					square( end.x, end.y, ( mouse.mouseLock.near === check.to )?selectedHotSpot:"rgb(255,255,255)" );
					const start = check.from;
					square( start.x, start.y, ( mouse.mouseLock.near === check.from )?selectedHotSpot:"rgb(255,255,255)" );
	
				}else {
					triangle( check.line.r.o.x, check.line.r.o.y, ( mouse.mouseLock.near === mouse.CurOrigin )?selectedHotSpot:wallOriginColor );
					const end = check.to;
					square( end.x, end.y, ( mouse.mouseLock.near === check.to )?selectedHotSpot:"rgb(0,0,0)" );
					const start = check.from;
					square( start.x, start.y, ( mouse.mouseLock.near === check.from )?selectedHotSpot:"rgb(0,0,0)" );
				}
			}
			check = check.next(priorend);
		}while( check !== start )
		// and go back to initial start point


	}

	function DrawDisplayGrid() {
		const step = gridSpacing(l.scale);
		function lines(low,high,display,vertical) {
			for(let index=Math.ceil(low/step); index<=Math.floor(high/step); index++) {
				const pixel=display(index*step);
				ctx.strokeStyle=index===0 ? 'rgba(255,255,255,0.5)'
					: index%10===0 ? 'rgba(255,255,255,0.375)' : 'rgba(255,255,255,0.1875)';
				ctx.beginPath();
				ctx.moveTo(vertical ? pixel : 0, vertical ? 0 : pixel);
				ctx.lineTo(vertical ? pixel : l.w, vertical ? l.h : pixel);
				ctx.stroke();
			}
		}
		lines(REAL_X(0),REAL_X(l.w),DISPLAY_X,true);
		lines(REAL_Y(0),REAL_Y(l.h),DISPLAY_Y,false);
	}

	mouse.drawNear(mouse.rpos);
	drawCursor();

	// slope
	function triangle(x,y,c)
	{
		ctx.beginPath();
		ctx.strokeStyle = c||"rgb(0,127,0)"
		ctx.moveTo( DISPLAY_X( x ) - 4, DISPLAY_Y(y) + 3 );
		ctx.lineTo( DISPLAY_X( x )  + 4, DISPLAY_Y(y) + 3 );
		ctx.lineTo( DISPLAY_X( x )     , DISPLAY_Y(y) - 3 );
		ctx.lineTo( DISPLAY_X( x )  - 4, DISPLAY_Y(y) + 3 );
		ctx.stroke();	
	}	


	function square(x,y,c)
	{
		ctx.beginPath();
		ctx.strokeStyle = c||"rgb(0,0,127)"
		ctx.moveTo( DISPLAY_X( x )  - 3, DISPLAY_Y(y) - 3 );
		ctx.lineTo( DISPLAY_X( x )  + 3, DISPLAY_Y(y) - 3 );
		ctx.lineTo( DISPLAY_X( x )  + 3, DISPLAY_Y(y) + 3 );
		ctx.lineTo( DISPLAY_X( x )  - 3, DISPLAY_Y(y) + 3 );
		ctx.lineTo( DISPLAY_X( x )  - 3, DISPLAY_Y(y) - 3 );
		ctx.stroke();	
	}	

}

function releaseHandle() {
	const lock = mouse.mouseLock;
	if(lock.drag) l.ws.send('{op:endDrag}');
	lock.near = null; lock.to = ''; lock.drag = false;
	lock.anchor = null; lock.wallId = lock.sectorId = undefined;
	lock.releasedAt = new Vector().set(mouse.rpos);
}

function refreshHandle() {
	const lock = mouse.mouseLock;
	if( !lock.near ) return;
	const wall = lock.wallId === undefined ? mouse.CurWall : l.world.walls[lock.wallId];
	const sector = lock.sectorId === undefined ? mouse.CurSector : l.world.sectors[lock.sectorId];
	lock.near = lock.to === 'CurSecOrigin' ? sector?.origin
		: lock.to === 'CurOrigin' ? wall?.line.r.o
		: lock.to === 'CurEnds[0]' ? wall?.from
		: (lock.to === 'CurEnds[1]' || lock.to === 'CurSlope') ? wall?.to : null;
	if( !lock.near ) { lock.drag = false; lock.to = ''; lock.wallId = lock.sectorId = undefined; }
	else {
		if(wall && lock.to !== 'CurSecOrigin') { mouse.CurWall = wall; mouse.CurWalls = [wall]; }
		mouse.CurSector = sector; mouse.CurSectors = sector ? [sector] : [];
	}
}

function drawCursor() {
	refreshHandle();
	const near = mouse.mouseLock.near;
	const x = near ? DISPLAY_X(near.x) : mouse.pos.x;
	const y = near ? DISPLAY_Y(near.y) : mouse.pos.y;
	if( l.cursor instanceof HTMLImageElement && l.cursor.complete )
		l.worldCtx.drawImage(l.cursor, x-l.cursorSpot.x, y-l.cursorSpot.y);
	if( mouse.mark ) {
		const ctx = l.worldCtx;
		ctx.save(); ctx.strokeStyle = '#ffcc00'; ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(DISPLAY_X(mouse.mark.start.x), DISPLAY_Y(mouse.mark.start.y));
		ctx.lineTo(DISPLAY_X(mouse.mark.end.x), DISPLAY_Y(mouse.mark.end.y)); ctx.stroke();
		for( const wall of mouse.mark.walls ) {
			ctx.beginPath(); ctx.moveTo(DISPLAY_X(wall.from.x), DISPLAY_Y(wall.from.y));
			ctx.lineTo(DISPLAY_X(wall.to.x), DISPLAY_Y(wall.to.y)); ctx.stroke();
		}
		ctx.restore();
	}
}

let markingMenu = null;
function setupMenu(mark) {
	const menu = markingMenu ||= popups.createMenu();
	menu.hide();
	menu.reset();
	const walls = mark.walls;
	if( mark.sector ) menu.addItem('Delete Sector', () => {
		l.ws.send(JSOX.stringify({op:'deleteSector',id:mark.sector.id}));
		mouse.mark = null; canvasRedraw();
	});
	else if( walls.length === 2 && !walls[0].into && !walls[1].into && walls[0].sector !== walls[1].sector )
		menu.addItem('Merge Walls (second onto first)', () => {
			l.ws.send(JSOX.stringify({op:'mergeWalls', first:walls[0].id, second:walls[1].id}));
			mouse.mark = null; canvasRedraw();
		});
	else if( walls.length === 1 ) menu.addItem('Break Wall', () => {
		l.ws.send(JSOX.stringify({op:'splitWall', wall:walls[0].id, start:mark.start, end:mark.end}));
		mouse.mark = null; canvasRedraw();
	});
	else menu.addItem('Mark two unjoined walls in different sectors to merge', () => {});
	if( !mark.sector && walls.length === 1 && walls[0].into ) menu.addItem('Peel Walls', () => {
		l.ws.send(JSOX.stringify({op:'peelWall',id:walls[0].id}));
		mouse.mark = null; canvasRedraw();
	});
	menu.addItem('Clear mark', () => { mouse.mark = null; canvasRedraw(); });
	return menu;
}

function setupWorld( world ) {
	l.bots?.dispose(); l.bots=null;
	l.portal?.dispose(); l.portal=null;
	l.visibility?.dispose(); l.visibility=null;
	const editor = new popups.create( "World Editor", app );
	const canvas = l.canvas = document.createElement( "canvas" );

	
	editor.appendChild( canvas );
	
	canvas.style.cursor = 'default';
	canvas.title = 'Move the pointer 30 pixels to release a soft lock, or press Escape. Held drags stay attached.';
	function canvasPoint(evt) {
		const rect = canvas.getBoundingClientRect();
		return { x:(evt.clientX-rect.left)*canvas.width/rect.width,
			y:(evt.clientY-rect.top)*canvas.height/rect.height };
	}
	editor.divContent.style.position = "relative";
	// Absolute mouse coordinates are used throughout this editor.

	l.world = world.restoreSectorOwners();

	canvas.addEventListener( "wheel", (evt)=>{
		evt.preventDefault();
		if( evt.deltaY > 0 )
		{
			const oldx = REAL_X( mouse.pos.x );
			const oldy = REAL_Y( mouse.pos.y );

			l.scale *= 1.1;
			const newx = REAL_X(mouse.pos.x );
			const newy = REAL_Y( mouse.pos.y );

			l.xOfs += newx - oldx;
			l.yOfs += newy - oldy;
			canvasRedraw();
		}else {
			const oldx = REAL_X( mouse.pos.x );
			const oldy = REAL_Y( mouse.pos.y );
			l.scale /= 1.1;
			const newx = REAL_X(mouse.pos.x );
			const newy = REAL_Y( mouse.pos.y );
			l.xOfs += newx - oldx;
			l.yOfs += newy - oldy;
			canvasRedraw();
		}
	})
	canvas.addEventListener( "mousedown", (evt)=>{
		evt.preventDefault();
		evt.stopPropagation();
		markingMenu?.hide();
		if( (evt.buttons & 2)  || ( (evt.buttons & 1) && editorState.commandClick/*event.metaKey*/ ) ) {
			evt.stopPropagation();
			const {x,y} = canvasPoint(evt);
			mouse.pos.x = x; mouse.pos.y = y;
			const start = new Vector(REAL_X(x), REAL_Y(y));
			const sector = l.world.sectors.find(s=>s && Near(s.origin,start,REAL_SCALE(10)));
			mouse.mark = {start, end:new Vector().set(start), walls:[], active:true,sector};
			mouse.drag = mouse.mouseLock.drag = false;
			canvasRedraw();
		} else {
			const {x,y} = canvasPoint(evt);
			mouse.mark = null;
			mouse.pos.x = x;
			mouse.pos.y = y;
			mouse.rpos.x = REAL_X(x);
			mouse.rpos.y = REAL_Y(y);
			if(evt.shiftKey) cs.value=true;
			if( mouse.mouseLock.near && !editorState.lockDrag ){
				mouse.mouseLock.drag = true;
			}else
				mouse.drag = true;
		}
	})

	function Color(r,g,b){
		return `rgb(${r},${g},${b})`
	}


	function updateWall(pNewWall) {
		if(mouse.mouseLock.near) return;
		mouse.CurWall = pNewWall;
		mouse.CurWalls = [pNewWall];
	}


	canvas.addEventListener( "mousemove", (evt)=>{
		const {x,y} = canvasPoint(evt);
		if( mouse.mark?.active ) {
			mouse.pos.x = x; mouse.pos.y = y;
			mouse.mark.end.set(new Vector(REAL_X(x), REAL_Y(y)));
			mouse.mark.walls = l.world.findWallsAlong(mouse.mark.start, mouse.mark.end);
			if( !Near(mouse.mark.start,mouse.mark.end,REAL_SCALE(5)) ) mouse.mark.sector = null;
			canvasRedraw(); return;
		}

		const delx = x - mouse.pos.x;
		const dely = y - mouse.pos.y ;
		let o = new Vector( REAL_X(x), REAL_Y(y), 0 );
		let del = new Vector( REAL_SCALE(delx), REAL_SCALE(dely) );
		if(!mouse.drag) mouse.isNear(o,del);


		if( delx > 0 )
			mouse.delxaccum ++;
		else if( delx < 0 )
			mouse.delxaccum--;
		if( dely > 0 )
			mouse.delyaccum ++;
		else if( dely < 0 )
			mouse.delyaccum--;

		const rx = REAL_SCALE( x - mouse.pos.x);
		const ry = REAL_SCALE( y - mouse.pos.y);

		if( mouse.drag ) {
			// this is dragigng the background coordinate system.
			l.xOfs += rx;
			l.yOfs += ry;
		}
		if( mouse.mouseLock.drag && mouse.mouseLock.near ) {
			const t = (mouse.mouseLock.to === "CurSecOrigin")?"S"
				:(mouse.mouseLock.to === "CurEnds[0]")?"e0"
				:(mouse.mouseLock.to === "CurEnds[1]")?"e1"
				:(mouse.mouseLock.to === "CurSlope")?"s"
				:(mouse.mouseLock.to === "CurOrigin")?"o":"''";
				if( !t ) {
					console.log( "Seelction not found?", mouse.mouseLock.to );
				}
			// initial offset of newly created wall is realtive to My scale...
			console.log( "Sending a type of move...", t, mouse.CurWall?mouse.CurWall.id:-1);
			l.ws.send( `{op:move,t:${t},id:${mouse.CurSector&&mouse.CurSector.id},wid:${mouse.CurWall?mouse.CurWall.id:-1},scale:${l.scale},lockCreate:${editorState.lockCreate},lockSlope:${editorState.lockSlope},gridLock:${editorState.gridLock},lockLineOrigin:${editorState.lockLineOrigin},x:${rx},y:${ry}}`)
		}

		else if( !mouse.mouseLock.near && !mouse.drag ) {
			if( !(  mouse.flags.bMarkingMerge 
				|| mouse.flags.bSelect
				|| mouse.flags.bLocked ) )
		  {
			  if( !mouse.flags.bNormalMode )
			  {
				let pNewWall;
				let ps = null;
  
				if( !mouse.flags.bSectorList 
				   && !mouse.flags.bWallList )
				{
					let draw = false;
  
					  if( mouse.CurSector  )
					  {
						pNewWall = mouse.CurSector.findWall( del, o );
						if(  pNewWall && ( pNewWall !== mouse.CurWall ) ) 
						{
							updateWall( pNewWall );
							//BalanceALine( mouse.pWorld, GetWallLine( mouse.pWorld, pNewWall ) );
							draw = true;
						}
					} else if( mouse.priorCurrentSector  ) {
						pNewWall = mouse.priorCurrentSector.findWall( del, o );
						if( pNewWall && ( pNewWall !== mouse.CurWall ) ) 
						{
							updateWall( pNewWall );
							//BalanceALine( mouse.pWorld, GetWallLine( mouse.pWorld, pNewWall ) );
							draw = true;
						}
					  } else {

					  }
					  //else
					  //	lprintf( "no current sector..." );
  
					  o.x = REAL_X( x );
					  o.y = REAL_Y( y );

					if( !( ps = mouse.CurSector ) ||
						!( ps.contains( o ) ) )
							ps = l.world.getSectorAround( o );

							
					  if( ps  && ( ps != mouse.CurSector ) )
					  {
						  //console.log( "marking new current sector? " );
						  mouse.CurSecOrigin = ps.r.o;
						  mouse.CurSector = ps;
						  mouse.CurSectors.push( mouse.CurSector );
  
						  mouse.nWalls = 1;
  
						  if( mouse.CurWall &&
								!mouse.CurSector.has( mouse.CurWall ) ){
							  //mouse.CurWall = mouse.CurWall.into;
							  //console.log( "Also set a wall here...2")
							}else						   {
							  //mouse.CurWall = ps.wall;
							  //console.log( "Also set a wall here...")
							}
							mouse.CurWalls.length = 0;
						  	mouse.CurWalls.push( mouse.CurWall );
						  /*
						  BalanceALine( mouse.pWorld, mouse.CurWall
							  , GetWallLine( mouse.pWorld, mouse.CurWall ) 
							  , 
							  );
							  */
						  draw = true;
					  }else {
						  if( !ps && mouse.CurSector ){
							  draw = true;
							  mouse.priorCurrentSector = mouse.CurSector;
							  mouse.CurSector = null;
							  mouse.CurSectors.length = 0;
						  }
					  }
					  if( draw )
						  canvasRedraw( );
				  } 
			  }
		  }	
  
		}

		mouse.pos.x = x;//mouse.x + (x-mouse.x)/2;
		mouse.pos.y = y;//mouse.y + (y-mouse.y)/2;
		mouse.rpos.x = REAL_X(x);
		mouse.rpos.y = REAL_Y(y);
		canvasRedraw();
	})
	function endDrag(evt) {
		if( l.canvas !== canvas ) return;
		if( mouse.mark?.active ) {
			if( evt?.type === 'mouseup' ) {
				const {x,y} = canvasPoint(evt);
				mouse.mark.end.set(new Vector(REAL_X(x), REAL_Y(y)));
				mouse.mark.walls = l.world.findWallsAlong(mouse.mark.start, mouse.mark.end);
				mouse.mark.active = false;
				const mark = mouse.mark;
				// Open after the release click, so native popover light-dismiss
				// does not immediately close the menu that this gesture opened.
				setTimeout(() => {
					if( mouse.mark === mark && l.canvas === canvas )
						setupMenu(mark).show(evt.clientX, evt.clientY);
				}, 0);
			} else mouse.mark = null;
			canvasRedraw();
		}
		if( mouse.mouseLock.drag ) {
			l.ws.send( '{op:endDrag}' );
			mouse.mouseLock.anchor = new Vector().set(mouse.rpos);
		}
		mouse.drag = false;
		mouse.mouseLock.drag = false;
	}
	window.addEventListener( "mouseup", endDrag );


	function keyMode(evt) {
		if( l.canvas !== canvas ) return;
		const down = evt.type === 'keydown';
		// Capture modifiers before a viewer or input consumes keyboard events.
		if(evt.key==='Shift'){cs.value=down;return;}
		if(evt.key==='Control'){lo.value=down;return;}
		if(evt.key==='Meta'){cmd.value=down;return;}
		if(evt.target.closest?.('input:not([type=checkbox]), textarea, [contenteditable=true]') ||
			evt.composedPath?.().some(node=>node.dataset?.interiorEditor))return;
		if(evt.key === 'Escape') {
			evt.preventDefault();
			if(down) { releaseHandle(); mouse.mark = null; markingMenu?.hide(); canvasRedraw(); }
			return;
		}
		if( evt.code === 'Tab' ) {
			evt.preventDefault();
			if( down && !evt.repeat ) ld.value = !ld.value;
		}
	}
	document.body.addEventListener('keydown', keyMode,true);
	document.body.addEventListener('keyup', keyMode,true);
	window.addEventListener('blur', () => {
		if( l.canvas !== canvas ) return;
		endDrag();
		cs.value = lo.value = cmd.value = false;
	});

	canvas.addEventListener('contextmenu', function(evt){
		evt.preventDefault();
		evt.stopPropagation();
   	 return false;
	}); 
	l.w = canvas.width = 1024;
	l.h = canvas.height = 768;
	l.xOfs = (l.w/2)*l.scale;
	l.yOfs = (l.h/2)*l.scale;
	
	l.worldCtx= canvas.getContext( "2d" );

	editor.appendChild( canvas );
	const toggles = document.createElement( "div" );
	toggles.style.position = "absolute";
	toggles.style.left = 0;
	toggles.style.top = 0;
	function modeCheckbox(field, text) {
		const label = document.createElement('label');
		const input = document.createElement('input');
		input.type = 'checkbox';
		input.checked = editorState[field];
		label.append(input, document.createTextNode(text));
		toggles.appendChild(label);
		function set(value) {
			editorState[field] = input.checked = !!value;

			canvasRedraw();
		}
		input.addEventListener('change', () => set(input.checked));
		return { get value() { return editorState[field]; }, set value(value) { set(value); } };
	}
	const cmd = modeCheckbox('commandClick', 'Command click (Meta)');
	const lo = modeCheckbox('lockLineOrigin', 'Lock Origin (Ctrl)');
	const cs = modeCheckbox('lockCreate', 'Create Sector (Shift)');
	const ls = modeCheckbox('lockSlope', 'Lock Slopes');
	modeCheckbox('gridLock', 'Grid Lock');
	const ld = modeCheckbox('lockDrag', 'Lock Drag (Tab)');
	const sight=document.createElement('button');
	let viewerBots=[];
	const publishBots=bots=>{
		if(l.canvas!==canvas)return;
		viewerBots=bots.map((bot,i)=>({id:bot.id || i+1,pose:{...bot.pose},radius:bot.radius || .2,invalid:!!bot.invalid}));
		l.portal?.updateBots();l.visibility?.updateBots();
	};
	const getBots=()=>viewerBots;
	// Saved bodies are displayable without constructing any Brainboard iframes.
	botRequest({op:'loadBots',worldName:l.worldName}).then(saved=>{
		if(l.canvas!==canvas || l.bots?.loaded)return;
		publishBots(saved.bots.map((bot,i)=>({...bot,id:i+1})));
	}).catch(error=>{if(l.canvas===canvas)popups.simpleNotice('Bot display',error.message);});
	sight.textContent='Line of sight';
	sight.addEventListener('click',()=>{
		if(l.visibility) {l.visibility.popup.show();return;}
		l.visibility=new VisibilityViewer({popups,parent:app,getWorld:()=>l.world,getBots,
			sectorId:mouse.CurSector?.id,onClose:()=>{l.visibility=null;}});
	});
	toggles.appendChild(sight);
	const portal=document.createElement('button');portal.textContent='3D editor / viewer';
	portal.addEventListener('click',()=>{
		if(l.portal){l.portal.popup.show();return;}
		l.portal=new PortalViewer({popups,parent:app,getWorld:()=>l.world,getBots,sectorId:mouse.CurSector?.id,
			send:message=>l.ws?.send(JSOX.stringify(message)),onClose:()=>{l.portal=null;}});
	});
	toggles.appendChild(portal);
	const bots=document.createElement('button');bots.textContent='Bot lab';
	bots.addEventListener('click',async()=>{
		if(l.bots){l.bots.popup.show();return;}
		bots.disabled=true;
		try {
			const world=l.world;
			const {BotViewer}=await import('./bot-view.mjs');
			if(l.world!==world)return;
			l.bots=new BotViewer({popups,parent:app,getWorld:()=>l.world,worldName:l.worldName,sectorId:mouse.CurSector?.id,request:botRequest,onBodies:publishBots,onClose:()=>l.bots=null});
		}catch(error){popups.simpleNotice('Bot lab',error.message);}
		finally{bots.disabled=false;}
	});
	toggles.appendChild(bots);


	editor.appendChild( toggles )

	canvasRedraw();
	console.log( "Okay world data:", world.name );
	return editor;
}

function dispatchChanges( ) {
	if( l.refresh ) {
		l.bots?.updateWorld();
		l.portal?.updateWorld();
		l.visibility?.updateWorld();
		canvasRedraw();
		//for( let update of l.updates )
		//	update.on( "flush" );
		//l.updates.length = 0;
		l.refresh = false;
	}
}

let selector = null;
const botRequests=new Map();let botRequestId=0;
function botRequest(message) {
	return new Promise((resolve,reject)=>{
		if(l.ws?.readyState!==1){reject(new Error('Not connected to the world server'));return;}
		const requestId=++botRequestId;
		const timer=setTimeout(()=>{botRequests.delete(requestId);reject(new Error('Bot storage request timed out; reopen Bot lab before saving again.'));},15000);
		botRequests.set(requestId,{resolve,reject,timer});
		try{l.ws.send({...message,requestId});}catch(error){clearTimeout(timer);botRequests.delete(requestId);reject(error);}
	});
}
function processMessage( msg ) {
	if(msg.op==='botStorage') {
		const pending=botRequests.get(msg.requestId);if(!pending)return;
		botRequests.delete(msg.requestId);clearTimeout(pending.timer);
		if(msg.error)pending.reject(Object.assign(new Error(msg.error),{code:msg.code}));else pending.resolve(msg.data);
	} else if( msg.op === "worlds" ) {
		if( selector ) selector.remove();
		selector = selectWorld( msg.worlds );

	} else if( msg.op === "error" ) {
		l.portal?.cancelDrag();
		popups.simpleNotice( "Error", msg.error, ()=>{
			selector?.show();
		});
	} else if( msg.op === "world" ) {
		console.log( "SETUP" );
		l.editor = setupWorld( msg.world );
	} else if( msg.op === "deleteWorld" ) {
		if( selector ) selector.delWorld( msg.world );
		// if it is the one open in the editor, it is gone out from under us
		if( l.worldName && l.worldName === msg.world.name ) {
			l.bots?.dispose(); l.bots=null;
			l.portal?.dispose(); l.portal=null;
			l.visibility?.dispose(); l.visibility=null;
			if( l.editor ) {
				l.editor.remove();
				l.editor = null;
				l.canvas = null;
			}
			l.world = null;
			l.worldName = null;
			popups.simpleNotice( "World deleted"
			                   , "'" + msg.world.name + "' was deleted."
			                   , ()=>{ if( selector ) selector.show(); } );
		}
	} else if( msg.op === "worldUpdate" ) {
		mouse.mark = null;
		const wallId = mouse.CurWall?.id, sectorId = mouse.CurSector?.id;
		l.world = msg.world.restoreSectorOwners();
		markingMenu?.hide();
		mouse.CurWall = l.world.walls[wallId] || null;
		mouse.CurSector = l.world.sectors[sectorId] || null;
		mouse.CurWalls = mouse.CurWall ? [mouse.CurWall] : [];
		mouse.CurSectors = mouse.CurSector ? [mouse.CurSector] : [];
		mouse.CurSecOrigin = mouse.CurSector?.r.o;
		mouse.CurOrigin = mouse.CurWall?.line.r.o;
		mouse.CurEnds = mouse.CurWall ? [mouse.CurWall.from, mouse.CurWall.to] : [null, null];
		mouse.CurSlope = mouse.CurWall?.line.ptTo;
		refreshHandle();
		l.refresh = true;
	} else if( msg.op === "newWorld" ) {
		console.log( "add World Live" );
		l.editor = selector.addWorld( msg.world );
	} else if( msg.op === "Line" ) {
		// update line message (from world update?)
		l.refresh = true;
		l.world.lines[msg.id].set(msg.data);
	} else if( msg.op === "line" ) {
		// create line message....
		l.refresh = true;
		l.world.lines[msg.id].set(msg.data);
	} else if( msg.op === "Sector" ) {
		l.world.sectors[msg.id].set(msg.data);
		l.refresh = true;
	} else if( msg.op === "wall" || msg.op === "Wall" || msg.op === "sector" ) {
		// Typed JSOX revival has already applied these objects to the world pools.
		l.refresh = true;
	} else if( msg.op === "create" ) {
		console.log( "Create is mostly unimplemented:", msg );
		if( msg.sub === "sector" ) {
		}	
	} else if( msg.op === "use" ) {
		if( msg.t === "W" ) {
			mouse.CurWalls.length = 0;
			mouse.CurWall = l.world.walls[msg.id];
			mouse.CurSector = mouse.CurWall.sector;
			mouse.CurWalls.push( mouse.CurWall );
			mouse.mouseLock.near = mouse.CurWall.line.r.o;
			mouse.mouseLock.to = "CurOrigin";
			mouse.mouseLock.wallId = mouse.CurWall.id;
			mouse.mouseLock.sectorId = mouse.CurSector?.id;
			l.refresh = true;
		}
	} else if( msg.op === "move" ) {
		if( msg.t === "S" ) {
			// sector
			l.world.sectors[msg.id].move(msg.x,msg.y);
		}
		if( msg.t === "n" ) {
			// slope
		}
		if( msg.t === "o" ) {
			// wall origin
		}
	} else if( msg.op === "error" ) {
	  	console.log( "ERROR:", msg );
	} else {
		console.log( "Unhandled:", msg );
	}
}


function processImage( image, r,g,b ) {
	const gameBoard = document.createElement( "canvas" );
	const gameCtx = gameBoard.getContext( "2d" ) ;
	gameBoard.width = image.width;
	gameBoard.height = image.height;
	gameCtx.fillStyle = "transparent";
	gameCtx.fillStroke = "transparent";
	gameCtx.clearRect( 0, 0, 500, 500 );
	var myImageData = gameCtx.getImageData(0, 0, image.width, image.height);
	gameCtx.drawImage(image, 0, 0);
	var myImageData = gameCtx.getImageData(0, 0, image.width, image.height);
	var outImageData = gameCtx.createImageData(image.width, image.height);
	var numBytes = myImageData.data.length;
	for( let n = 0; n < numBytes; n+=4 ) {
		outImageData.data[n+0] = 255-myImageData.data[n+0];
		outImageData.data[n+1] = 255-myImageData.data[n+1];
		outImageData.data[n+2] = 255-myImageData.data[n+2];
		// keep same alpha mask, just invert color channels.
		outImageData.data[n+3] = myImageData.data[n+3];
	}
	gameCtx.putImageData(outImageData, 0, 0)
	var image = new Image();
	image.src = gameBoard.toDataURL();
	return image;
}


function newImage(src) {  
	return new Promise( (res,rej)=>{
	var i = new Image();
	i.crossOrigin = "Anonymous";
	i.src = src;
	requiredImages.push( i );
	i.onload = ()=>{
		const idx = requiredImages.findIndex( img=>img===i);
		if( idx >= 0 ) requiredImages.splice( idx, 1 );
			res(i);
			//DOM_text.innerHTML = "Loading... " + (100 - 100*requiredImages.length / maxRequired );
			//if( requiredImages == 0 ) doWork(); };
	};
	i.onerror = ()=>{
		const idx = requiredImages.findIndex( img=>img===i);
		if( idx >= 0 ) requiredImages.splice( idx, 1 );
		rej(i);
	}
	
	})
}


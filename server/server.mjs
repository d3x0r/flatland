

const colons = import.meta.url.split(':');
const where = colons.length===2?colons[1].substring(1):colons[2];
const nearIdx = where.lastIndexOf( "/" );
const nearPath = where.substring(0, nearIdx );
console.log( "I think this works for a windows path:...", import.meta.url, nearPath, where );

import {encodeWorld,decodeWorld,readWorldData} from './world-codec.mjs';
import {idleSave} from './idle-save.mjs';
import {editInteriorWall,editInteriorHandle,editSectorHeights,editPlanarGeometry} from './interior-edits.mjs';
import {ObjectWorldStore} from './object-world-store.mjs';
import {gridSpacing,gridDragDelta} from '../flatland_client/grid.mjs';
import {sack} from "sack.vfs";

const JSOX = sack.JSOX;
import {ObjectStorage} from "sack.vfs/object-storage"
const storage = new ObjectStorage( "store.os" );
const objectWorlds = new ObjectWorldStore(new ObjectStorage('objects.os'));
import {Protocol} from "sack.vfs/protocol";
import {classes,World} from "../flatland_client/flatland.classes.mjs";

import {handleRequest as socketHandleRequest} from "@d3x0r/socket-service";

//const loginCode = sack.HTTPS.get( { port:8089, hostname:"d3x0r.org", path:"serviceLogin.mjs" } );
//  eval( loginCode ); ... (sort-of)
import {enableLogin,UserDbRemote} from "@d3x0r/user-database-remote/enableLogin";
UserDbRemote.on( "expect", expect );


const connections = new Map();

function expect( msg ) {
	console.log( "Told to expect a user: does this result with my own unique ID?"
	           , msg );

	const id   = sack.Id();
	const user = msg;
	connections.set( id, user );
	// lookup my own user ? Prepare with right object?
	// connections.set( msg.something, msg ) ;
	return id;
}

classes.setEncoders( JSOX );
classes.setDecoders( JSOX );

const l = {
	worlds : []
	,
	loading : [], // loading (on load menu)
}


// The unique, consistent id the user database returns. Kept in one place because
// the shape of the login message is still settling -- see the console.log in
// expect() for what a tower actually sends.
function userId( user ) {
	if( !user ) return null;
	return user.userId || user.id || user.name || null;
}

class GameWorld {
	#playerList = [];
	#world      = null;
	#deleted    = false;
	#saver = null;
	#objectSaver = null;
	#objectKey = null;
	name        = null;
	// id of whoever created it; null for worlds already on disk, which predate
	// this being recorded, so they are treated as unowned.
	owner       = null;

	constructor( name, owner ) { this.name = name; this.owner = owner || null; }

	get players() { return this.#playerList.length; }
	get deleted() { return this.#deleted; }
	// Once deleted nothing may load or write this world again -- in particular the
	// catch below would otherwise happily recreate the file it just lost.
	markDeleted() {
		this.#deleted = true; this.#world = null;
		return Promise.all([this.#saver?.cancel(),this.#objectSaver?.cancel()]);
	}
	attachSaving(world,file) {
		this.#objectKey=file.id;
		objectWorlds.trackWorld(file.id,world);
		this.#saver = idleSave(async()=>{
			if(this.#deleted) return;
			const id=await file.write(encodeWorld(world));
			if(!id) throw new Error('Storage did not confirm the write');
		}, {onError:error=>console.error('Saving world failed; will retry:',this.name,error)});
		this.#objectSaver = idleSave(async()=>{
			if(!this.#deleted) await objectWorlds.saveWorld(file.id,this.name,world);
		}, {onError:error=>console.error('Saving geometry objects failed; will retry:',this.name,error)});
		const changed=()=>{this.#saver.changed();this.#objectSaver.changed();};
		world.on('update',changed);
		world.on('topology',changed);
		world.on('create',changed); world.on('destroy',changed);
		for(const pool of [world.lineSet,world.wallSet,world.sectorSet,world.nameSet,world.textureSet]) pool.on('update',changed);
		// Seed or reconcile the parallel database when this world is opened.
		this.#objectSaver.changed();
	}
	flushSave() { return Promise.all([this.#saver?.flush(),this.#objectSaver?.flush()]); }
	async bots(message) {
		await this.world;
		await this.#objectSaver.flush();
		if(this.#deleted)throw new Error('World was deleted');
		return message.op==='saveBots'
			? objectWorlds.saveBots(this.#objectKey,message.revision,message.data)
			: objectWorlds.loadBots(this.#objectKey);
	}
	set world( w ) { this.#world = Promise.resolve( w ) };
	get world() {
		if( this.#deleted )
			return Promise.reject( new Error( "World was deleted: " + this.name ) );
		if( !this.#world ) {
			this.#world = root.open( this.name )
			     .then( file => { return readWorldData(file).then( async data => {
				            if(this.#deleted) throw new Error('World was deleted: '+this.name);
				            // Decode raw bytes with the client's cyclic-graph decoder.
				            const w = data ? decodeWorld(data) : new World();
				            if( !data ) {
					            w.createSquareSector( 0, 0 );
					            await file.write( encodeWorld(w) );
				            }
				            this.attachSaving(w,file);
				            setupWorldEvents( this, w );
				            console.log( "Parsed:", w, data );
				            return w;
			            } ) } )
			     .catch(error=>{ this.#world=null; throw error; });
		}
		console.log( "world should be some sort of promise", this.#world )
		return this.#world;
	}
	addPlayer( ws ) { this.#playerList.push( ws ); }
	delPlayer( ws ) {
		var idx = this.#playerList.findIndex( p => p === ws );
		if( idx >= 0 )
			this.#playerList.splice( idx, 1 );
		else
			console.log( "Failed to find player to remove." );
	}
	send( from, msg ) {
		//if( "object" === typeof msg ) msg = JSOX.stringify( msg );
		for( let p = 0; p < this.#playerList.length; p++ ) {
			const to = this.#playerList[ p ];
			if( to.readyState === 1 )
				to.send( msg );
			else if( to.readyState == 3 ) {
				this.#playerList.splice( p, 1 );
				p--; // recheck this spot.
			}
		}
	}
}

// JSOX.toJSOX( "", GameWorld )

class FlatlandServer extends Protocol {

	constructor( opts, cb ) {
		//console.log( "Created server?" );
		const serverOpts = opts || {
			port : Number( process.argv[ 2 ] ) || process.env.PORT || 5000
			,
			resourcePath : nearPath + "/../flatland_client",
			npmPath : nearPath + "/.."
		};
		super( serverOpts );

		//console.log( "Listening on:", serverOpts.port );

		const app = this.server.app;
		this.server.addHandler( app.handle );
		this.server.addHandler( socketHandleRequest );

		enableLogin( this.server, this.server.app );
		//var serverOpts = opts || {port: Number(process.argv[2]) || process.env.PORT || 5000} ;

		//var server = sack.WebSocket.Server( serverOpts )
		console.log( "serving on " + serverOpts.port );


		this.on("connect", connect ) 

		function connect( ws ) {
			// console.log( "on connect:", ws );
			ws.noDelay   = true;
			ws.aggregate = true;

			const oldsend = ws.send.bind(ws);
			/*
			console.log( "Overriding send..." );
			ws.send = (msg)=>{ console.trace( "sending:", msg ); oldsend(msg ); }
			*/
			const state  = new ClientState( ws );
			// console.log( "Connect:", ws );

			ws.onmessage = function( msg_ ) {
				if(stopping) return;
				state.lastMessage = Date.now();
				try {
					const msg
						= ( "string" === typeof msg_ ) ? JSOX.parse( msg_ ) : msg_;
					// console.log( "Received data:", msg );
					// ws.send( msg );
					if( msg.op === "worlds" ) {
						ws.user = connections.get( msg.key[0] );
						ws.send(
							JSOX.stringify( { op : "worlds", worlds : l.worlds } ) );
						l.loading.push( ws );
					} else if( msg.op === "deleteWorld" ) {
						const oldIdx
							= l.worlds.findIndex( w => w.name === msg.world.name );
						if( oldIdx < 0 ) {
							ws.send( JSOX.stringify( {
								op : "error", error : "No such world" } ) );
							return;
						}
						const doomed = l.worlds[ oldIdx ];
						const who    = userId( ws.user );

						// Worlds already on disk have no recorded owner, so they stay
						// deletable; anything created since is owned.
						if( doomed.owner && doomed.owner !== who ) {
							console.log( "Refusing delete of '" + doomed.name
									+ "' owned by", doomed.owner, "requested by", who );
							ws.send( JSOX.stringify( {
								op : "error"
								,
								error : "That world belongs to someone else"
							} ) );
							return;
						}

						// stop any further load or write through this world first
						const stoppedSaving = doomed.markDeleted();
						l.worlds.splice( oldIdx, 1 );

						const notice = JSOX.stringify( {
							op : "deleteWorld", world : { name : doomed.name } } );
						// everyone looking at the selector
						for( let loading of l.loading ) loading.send( notice );
						// and everyone currently inside it
						doomed.send( null, notice );

						stoppedSaving.then(()=>removeWorldFile( doomed.name ))
							.then( ( gone ) => {
								console.log( "Deleted world '" + doomed.name
										+ "' (stored:", gone, ") by", who );
							} )
							.catch( ( err ) => {
								console.log( "Failed removing world file:", err );
							} );
					} else if( msg.op === "world" ) {
						const newWorld
							= l.worlds.find( w => w.name === msg.world.name );
						const loadingIdx = l.loading.findIndex( w => w === ws );
						if( loadingIdx >= 0 )
							l.loading.splice( loadingIdx, 1 );
						if( newWorld ) {
							state.world = newWorld;
							// console.log( "SO WORLD?", newWorld );
							newWorld.addPlayer( ws );

							newWorld.world.then( ( world ) => {
								state.World       = world;
								state.world.world = world;
								if( !world )
									throw new Error( "WORLD FAILED TO LOAD" );
								console.log( "Loaded this world, and can now send it."
										, world );
								console.log( "SEND WORLD:\n", JSOX.stringify( world ) );
								ws.send( JSOX.stringify(
									{ op : "world", world : world } ) );
							} ).catch(error=>ws.send(JSOX.stringify({op:"error",error:"Could not load world: "+error.message})));
						}
					} else if( msg.op === 'loadBots' || msg.op === 'saveBots' ) {
						const world=state.world;
						const answer=payload=>{if(ws.readyState===1)ws.send(JSOX.stringify({op:'botStorage',requestId:msg.requestId,...payload}));};
						if(!world || world.deleted || msg.worldName!==world.name)answer({error:'Open the requested world before accessing its bots.'});
						else world.bots(msg).then(data=>answer({data})).catch(error=>answer({error:error.message,code:error.code}));
					} else if( msg.op === "editHandle3D" ) {
						try {editInteriorHandle(state.World,msg);}
						catch(error){ws.send(JSOX.stringify({op:'error',error:error.message}));}
					} else if( msg.op === "editWall3D" ) {
						try {editInteriorWall(state.World,msg);}
						catch(error){ws.send(JSOX.stringify({op:'error',error:error.message}));}
					} else if( msg.op === "setSectorHeights" ) {
						try {
							if(!state.World) throw new Error('Open a world first.');
							editSectorHeights(state.World,msg.id,msg.floorHeight,msg.ceilingHeight);
						} catch(error) {ws.send(JSOX.stringify({op:'error',error:error.message}));}
					} else if( msg.op === "peelWall" || msg.op === "deleteSector" ) {
						try {
							if( msg.op === 'deleteSector' ) editPlanarGeometry(state.World,w=>w.deleteSector(msg.id));
							else {
								const wall = state.World?.walls[msg.id];
								if( !wall ) throw new Error('The wall no longer exists.');
								editPlanarGeometry(state.World,w=>w.walls[msg.id].peel());
							}
						} catch(error) { ws.send(JSOX.stringify({op:'error',error:error.message})); }
					} else if( msg.op === "splitWall" ) {
						try {
							const wall = state.World?.walls[msg.wall];
							if( !wall ) throw new Error('The marked wall no longer exists.');
							editPlanarGeometry(state.World,w=>w.walls[msg.wall].splitAlong(msg.start,msg.end));
						} catch(error) { ws.send(JSOX.stringify({op:'error',error:error.message})); }
					} else if( msg.op === "mergeWalls" ) {
						const first = state.World?.walls[msg.first];
						const second = state.World?.walls[msg.second];
						try {
							if( !first || !second ) throw new Error('The marked walls no longer exist.');
							editPlanarGeometry(state.World,w=>w.walls[msg.first].weld(w.walls[msg.second]));
						} catch(error) { ws.send(JSOX.stringify({op:'error',error:error.message})); }
					} else if( msg.op === "endDrag" ) {
						state.lockCreated = null;
						state.gridDrag = {};
					} else if( msg.op === "move" ) {
						if( !state.World ) return;
						if( state.lockCreated && state.World.walls[state.lockCreated.id] !== state.lockCreated )
							state.lockCreated = null;
						if( msg.t === 'S' ? !state.World.sectors[msg.id] : !state.World.walls[msg.wid] ) return;
						if(msg.gridLock && Number.isFinite(msg.scale) && msg.scale>0) {
							const wall=state.lockCreated || state.World.walls[msg.wid];
							const point=msg.t==='S' ? state.World.sectors[msg.id].origin
								: msg.t==='e0' ? wall.from : (msg.t==='e1'||msg.t==='s') ? wall.to : wall.line.r.o;
							const delta=gridDragDelta(state.gridDrag,point,msg.x,msg.y,gridSpacing(msg.scale),msg.t+':'+(msg.t==='S'?msg.id:wall.id));
							msg.x=delta.x; msg.y=delta.y;
							if(msg.t==='s') { if(!wall.line.to) return; msg.x/=wall.line.to; msg.y/=wall.line.to; }
							if(!msg.x && !msg.y) return;
						} else state.gridDrag={};
						try {
						// console.log( "Server should use this to update also...");
						if( msg.t === 'S' ) {
							editPlanarGeometry(state.World,w=>w.moveSector( msg.id, msg.x, msg.y, msg.lockSlope ));
							// const m = JSOX.stringify(msg );
							// state.world.send( ws, m );
						}
						if( msg.t === 'o' ) {
							let newWall = null;
							if( msg.lockCreate && !state.lockCreated ) {
								newWall = editPlanarGeometry(state.World,w=>w.walls[msg.wid].addConnectedSector(25*msg.scale));
								state.lockCreated = newWall;
							} else {
								editPlanarGeometry(state.World,w=>w.walls[state.lockCreated?.id ?? msg.wid].move(msg.x,msg.y,msg.lockSlope));
							}
							state.World.on( "update" );
							if( newWall ) {
								// tell the creator to use the new line when moving.
								ws.send( JSOX.stringify(
									{ op : "use", t : "W", id : newWall.id } ) )
							}
							// const m = JSOX.stringify(msg );
							// state.world.send( ws, m );
						}
						if( msg.t === 's' ) {
							editPlanarGeometry(state.World,w=>w.walls[msg.wid].turn(msg.x,msg.y,msg.lockSlope));
							state.World.on( "update" );
							// const m = JSOX.stringify(msg );
							// state.world.send( ws, m );
						}
						if( msg.t === 'e0' ) {
							editPlanarGeometry(state.World,w=>w.walls[msg.wid].setStart(msg.x,msg.y,msg.lockSlope,msg.lockLineOrigin));
							state.World.on( "update" );
						}
						if( msg.t === 'e1' ) {
							editPlanarGeometry(state.World,w=>w.walls[msg.wid].setEnd(msg.x,msg.y,msg.lockLineOrigin,msg.lockSlope));
							state.World.on( "update" );
							// world.walls[msg.wall].move( msg.x, msg.y );
							// const m = JSOX.stringify(msg );
							// state.world.send( ws, m );
						}
						} catch(error){ws.send(JSOX.stringify({op:'error',error:error.message}));}
					} else if( msg.op === "create" ) {
						if( msg.sub === "world" ) {
							console.log( "Lookup", root, msg.name );
							if( !root ) {
								ws.send( JSOX.stringify( {
									op : "error"
									,
									error : "Directory not ready yet..."
								} ) );
								return;
							}

							root.has( msg.name )
								.then( ( exists ) => {
									console.log( "exists:", exists )
									if( exists ) {
										ws.send( JSOX.stringify( {
											op : "error"
											,
											error : "World already exists"
										} ) );
									}
									else {
										root.create( msg.name ).then( ( file ) => {
											if( !file ) {
												ws.send( JSOX.stringify( {
													op : "error"
													,
													error : "World already exists"
												} ) );
												throw new Error(
													"File already exists; did not create:"
													+ msg.name );
											} else {
												const newWorld
													= new GameWorld( msg.name
													               , userId( ws.user ) );
												l.worlds.push( newWorld );
												const loadingIdx = l.loading.findIndex(
													w => w === ws );
												if( loadingIdx >= 0 )
													l.loading.splice( loadingIdx, 1 );
												console.log( "CREATING WORLD TELL OTHERS?"
															, l.loading );
												for( let loading of l.loading ) {
													loading.send( JSOX.stringify( {
														op : "newWorld"
														,
														world : newWorld
													} ) );
												}
												console.log( "File:", newWorld );
												newWorld.addPlayer( ws );
												newWorld.world.then( ( world ) => {
													state.World = world;
													state.world = newWorld;
													ws.send( JSOX.stringify( {
														op : "world"
														,
														world : world
													} ) );
												} ).catch(error=>ws.send(JSOX.stringify({op:"error",error:"Could not create world: "+error.message})));
											}
										} );
									}
									return;
								} )
								.catch( ( asfd ) => {
									console.log(
										"This should have the file, but doesn't?"
										, asfd );
								} );
						}
					} else {
						// ws.close();
						console.log( "need to handle message:", msg );
					}
				} catch( err ) {
					console.log( "Error Parsing:", err, msg_ );
				}
			};

			ws.onclose = function( code, reason ) {
				// console.log( "Remote closed" );
				const loadingIdx = l.loading.findIndex( w => w === ws );
				if( loadingIdx >= 0 )
					l.loading.splice( loadingIdx, 1 );
				if( pingTimer )
					clearTimeout( pingTimer );

				console.log( "DELETE PLAYER:", state.world );
				if( state.world && !( state.world instanceof Promise ) )
					state.world.delPlayer( ws );
			};
			let pingTimer = null;
			pingTick();
			function pingTick() {
				let now = Date.now();
				if( ( now - state.lastMessage ) >= 30000 ) {
					// console.log( "Ping", (now - ws.lastMessage) );
					ws.ping();
					state.lastMessage = now;
				}

				pingTimer
					= setTimeout( pingTick, 30000 - ( now - state.lastMessage ) );
			}
		}
	}
}

// Drop a world's object and its directory entry.
// The directory store MUST be the deferred one: root.store(true) does not find a
// container for the root (its id is the "?" sentinel and it is in neither tracking
// map), so it writes a fresh orphan object and the real root is left untouched.
async function removeWorldFile( name ) {
	const idx = root.files.findIndex( f => f.name === name );
	if( idx < 0 ) return false;
	const file = root.files[ idx ];
	await objectWorlds.deleteWorld(file.id);
	try {
		await storage.delete( file.id );
	} catch( err ) {
		console.log( "Could not drop stored object for '" + name + "':", err );
	}
	root.files.splice( idx, 1 );
	await root.store(); // deferred on purpose -- see above
	return true;
}

function setupWorldEvents( newWorld, world ) {
	const sendBuffer = [];
	let topologyDirty = false;
	world.on('topology', () => { topologyDirty = true; });

	world.on( "update", () => {
		flush();
	} );
	console.trace( "World walls doesn't have events now??", world )
	world.wallSet.on( "use", ( wall ) => {
		enque( wall, { op : "use", t : "wall", id : wall.id } );
	} );
	world.wallSet.on( "update", ( wall ) => {
		enque( wall, { op : "Wall", id : wall.id, data : wall } );
	} );
	world.sectorSet.on( "update", ( sector ) => {
		enque( sector, { op : "Sector", id : sector.id, data : sector } );
	} );
	world.lineSet.on( "update", ( line ) => {
		enque( line, { op : 'Line', id : line.id, data : line } );
	} );

	world.wallSet.on( "create", ( wall ) => {
		topologyDirty = true;
		enque( wall, { op : 'wall', id : wall.id, wall : wall } );
	} );
	world.sectorSet.on( "create", ( sector ) => {
		topologyDirty = true;
		enque( sector, { op : 'sector', id : sector.id, sector : sector } );
	} );
	world.lineSet.on( "create", ( line ) => {
		topologyDirty = true;
		enque( line, { op : 'line', id : line.id, line : line } );
	} );

	world.wallSet.on(
	     "destroy",
	     ( wall ) => { enque( wall, { op : 'destroyWall', id : wall.id } ); } );
	world.sectorSet.on( "destroy", ( sector ) => {
		enque( sector, { op : 'destroySector', id : sector.id } );
	} );
	world.lineSet.on(
	     "destroy",
	     ( line ) => { enque( line, { op : 'destroyLine', id : line.id } ); } );

	function enque( obj, msg ) {
		if( obj ) {
			const type = Object.getPrototypeOf( obj );
			const oldbuffer
			     = sendBuffer.find( b => ( b.id === obj.id && b.t === type ) );
			if( !oldbuffer )
				sendBuffer.push( { t : type, id : obj.id
				                 , msg : msg } );
			else
				oldbuffer.msg = msg;
		} else {
			sendBuffer.push( { t : null, id : 0, msg : msg } );
		}
	}
	function flush() {
		if( !sendBuffer.length && !topologyDirty ) return;
		const buf = topologyDirty
			? JSOX.stringify( { op: 'worldUpdate', world } )
			: sendBuffer.map( b => JSOX.stringify(b.msg) ).join('');
		topologyDirty = false;
		// console.log( "--- WORLD UPDATE flush pending changes to all ----", buf
		// );
		sendBuffer.length = 0;
		newWorld.send( null, buf );
	}
}


const root = await storage.getRoot();

for( var file of root.files ) {
	if( !file.isDirectory ) {
		//console.log( "File?", file );
		l.worlds.push( new GameWorld( file.name ) );
	} else {
		// loaded for a player's private files?
	}
}

const server = new FlatlandServer();

class ClientState {
	World       = null;
	world       = null; // extend socket.
	lastMessage = Date.now();
	lockCreated = null;
	gridDrag = {};
	// console.log( "Connect:", ws );
	constructor( ws ) { this.ws = ws; }
}

// Task-manager stops and ordinary Ctrl-C flush pending edits before exiting.
let stopping = false;
for(const signal of ['SIGINT','SIGTERM','SIGBREAK']) process.on(signal,async()=>{
	if(stopping) return; stopping=true;
	try {
		await Promise.all(l.worlds.map(world=>world.flushSave()));
		await objectWorlds.flush();
		// New file IDs are published by ObjectStorage's directory idle timer.
		await new Promise(resolve=>setTimeout(resolve,200));
		process.exit(0);
	}
	catch(error) {console.error('Final world save failed:',error); stopping=false;}
});

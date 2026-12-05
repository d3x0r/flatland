
let drawLine = null;
import {JSOX} from "../node_modules/jsox/lib/jsox.mjs"
let util = {format(...a) { return (a).join( ' ' ) } };
//if( "undefined" === typeof window )
//	import('util').then( u=>util = u );

const _debug_revive = false;
const _debug_events = false;
const _debug_mating_update = false;

const localParseState = {
	world : null,
	
};

/**
 * const pool = new Pool( eventHandler, type ); // create a new pool
 * pool.get( id, {opts} ); // get or create a new object
 * pool.pack(); // remove empty members
 * pool.move( member, to ); // move a member to a new location
 * pool.drop( member ); // remove a member from the pool
 * pool.array; // get the array of members
 * pool.on( event, <handler function>/<data> ); // register an event handler
 *    events:
 *        create( member ) // member was created
 *        destroy( member ) // member was destroyed
 *        update( member ) // member was updated
 */

class Pool {
	#events = {};
	#free = [];
	#used = [];
	#class = null;
	parent = null;
	constructor( parentEventHandler, type ) {
		this.#class = type;
		this.parent = parentEventHandler;
	}
	get( id, opts ) {
		if( id === undefined ) {
			
		} else if( "object" === typeof id ) {
			opts = id;
			id = null;
		} else {
			let r = this.#used[id];
			if( !r ) {
				const fr = this.#free.findIndex( member=>member.id === id );
				if( fr >= 0 ) {
					r = this.#free[fr];
					this.#free.splice( fr, 1 );
					this.#used[id] = r;
				}
				if( opts ) {
					r.set( opts );
				} else
					throw new Error( "Existing object does not exist in pool.");
			} else {
				if( opts ) 
					r.set( opts );
			}
			return r;
		}
		if( this.#free.length ){
			const previous = this.#free.pop();
			const r = new this.#class(this,opts);
			r.id = previous.id;
			this.#used[r.id] = r;
			this.on("create", r );
			this.parent.on("create", r );
			return r;
		}else {
			const r = new this.#class(this,opts);
			r.id = this.#used.length;
			this.#used.push(r);
			this.on("create", r );
			this.parent.on("create", r );
			return r;
		}
	}
	// Get the member with this id, creating one at that id if it isn't here yet.
	// Revival needs this: allocating in encounter order and moving afterwards makes
	// `set id` call move(), which nulls the old slot and leaves a hole in the pool.
	getById( id, opts ) {
		let r = this.#used[id];
		if( !r ) {
			const fr = this.#free.findIndex( member=>member.id === id );
			if( fr >= 0 ) {
				r = this.#free[fr];
				this.#free.splice( fr, 1 );
			} else {
				r = new this.#class( this, null );
				r.id = id; // fresh member, so this takes without a move()
			}
			this.#used[id] = r;
			this.on( "create", r );
			this.parent.on( "create", r );
		}
		if( opts ) r.set( opts );
		return r;
	}
	// for each empty spot, move a used entry.
	pack() {
		let lastUsed;
		let cache = [];
		while( this.#free.length ) {
			let n;
			for( n = this.#used.length-1; n > 0; n-- ) 
				if( lastUsed = this.#used[n] ) break;
			const free = this.#free.pop();
			if( free.id < lastUsed ){
				this.#used[free.id] = lastUsed;
				this.#used[n] = null;
				lastUsed.id = free.id;
				cache.push(free);
				free.id = n; // drops this node anyway...
			}
		}
		this.#free = cache;
	}
	move( member, to ) {
		if( this.#used[to] ) throw new Error( "ID is already in use." );
		this.#used[member.id] = null;
		this.#used[to] = member;
	}
	get array() {
		return this.#used;
	}
	toObject() {
		return this.#used;
	}
	drop( w ) {
		this.#free.push(w);
		this.#used[w.id] = null;
		this.parent.on("destroy", w );
	}

	on( event, data, data2 ) {
		if( "function" === typeof data ) {
			//console.log( "REGSITERING EVENT IN", event );
			const newEvent = {cb:data,param:data2};
			if( event in this.#events )
				this.#events[event].push( newEvent );
			else
				this.#events[event] = [newEvent];
		}
		else{
			//console.log( "USING EVENT", event );
			
			if( event in this.#events ) {
				let result = null;
				this.#events[event].forEach( cb=>{ 
					const zz = cb.cb.call(cb.param,data,data2);
					if( result ) result = [result].push(zz);
					else result = zz;
				} );
				//console.log( "on event result:", result );
				return result;
			}
		}
	}
}

class PoolMember {
	#id = -1;
	#pool = null;
	#set = null;
	get id() {
		return this.#id;
	}
	set id( val ) {
		if( this.#id < 0 ) this.#id = val;
		else {
			if( this.#id !== val ) {
				console.log( "moving pool member manually" );
				this.#set.move( this, val );
				this.#id = val; // successfully moved to the new spot...
			}
		}
	}
	on( name,val ) {
		return this.#set.on(name,this,val);
	}
	get parent() {
		return this.#set.parent;
	}
	constructor( set ) {
		this.#set = set;
	}
}

class NameSet extends Pool {

	constructor(parent) {
		super( parent, Name );
	}

}

// see WallMsg -- fields collect here, the name is chosen at the end of the message
class NameMsg{
}


class Name extends PoolMember {
	static #autoid = 1;
	flags = { vertical : false };
	name = '';
	#set = null;
	// craete/allocate
	constructor(set, opts) {
		super( set );
		// opts is absent when the pool allocates a member to revive into
		this.name = ( opts && opts.name ) || ("Name " + Name.#autoid++);
	}

	set(opts) {
		this.name = opts.name;
		this.on( "update" );
	}

	static fromJSOX( field,val ) {
		if( field ) {
			_debug_revive && console.log( "revive name field:", field );
			this[field] = val; // assign here; a returned falsy value would be dropped
			return undefined;
		}
		const name = ( this.id === undefined )
		           ? localParseState.world.getName()             // no id sent; allocate
		           : localParseState.world.nameSet.getById( this.id );
		if( this.name  !== undefined && this.name !== null ) name.name = this.name;
		if( this.flags !== undefined && this.flags !== null )
			Object.assign( name.flags, this.flags );
		return name;
	}
}

//--------------------------------------------

class TextureSet extends Pool {
	constructor(parent) {
		super( parent, Texture );
	}
}

// see WallMsg -- fields collect here, the texture is chosen at the end of the message
class TextureMsg {
}

class Texture extends PoolMember{
	flags = { color : true };
	color = null;
	name = null;

	constructor(set) {
		super(set, Texture)
	}
	set(v) {
		let changed = false;
		if( this.color!= v.color ) { this.color = v.color; changed = true }
		if( this.name!= v.name ) { this.name = v.name; changed = true }
		this.on( "update" );
		return this;
	}
			
	SetSolidColor(c) {
		this.color = c;
	}

	static fromJSOX( field,val ) {
		if( field ) {
			_debug_revive && console.log( "revive texture field:", field );
			this[field] = val; // assign here; a returned falsy value would be dropped
			return undefined;
		}
		const texture = ( this.id === undefined )
		              ? localParseState.world.getTexture()       // no id sent; allocate
		              : localParseState.world.textureSet.getById( this.id );
		if( this.name  !== undefined ) texture.name  = this.name;
		if( this.color !== undefined ) texture.color = this.color; // used to be dropped
		if( this.flags !== undefined && this.flags !== null )
			Object.assign( texture.flags, this.flags );
		return texture;
	}

};

function AColor(r,g,b,a)
{

}
//--------------------------------------------

class Vector {
	x = 0;
	y = 0;
	z = 0;
	constructor(a,b,c) {
		if( "number" === typeof a ) {
			this.x = a;
			this.y = b;
		}
		if( "number" === typeof c ) {
				this.z = c;
		}
	}
	set(v) { 
		if( isNaN( v.x ) ) {
			console.trace( "found Nan setting vector", this, v );
		}
		this.x = v.x; this.y = v.y;this.z = v.z;
		return this;}
	sum(v ) {
		this.x += v.x;
		this.y += v.y;
		this.z += v.z;
		return this;
	}
	sub(a,b ) {
		this.x = a.x - b.x;
		this.y = a.y - b.y;
		this.z = a.z - b.z;
		return this;
	}
	add(a,b ) {
		this.x = a.x + b.x;
		this.y = a.y + b.y;
		this.z = a.z + b.z;
		return this;
	}
	scale(t ) {
		this.x *= t;
		this.y *= t;
		this.z *= t;
		return this;
	}
	addScaled( a, b, t ) {
		this.x = a.x + b.x * t;
		this.y = a.y + b.y * t;
		this.z = a.z + b.z * t;
		return this;
	}
	crossproduct(a,b) {
		this.x = a.y*b.z - a.z*b.y;
		this.y = a.z*b.x - a.x*b.z;
		this.z = a.x*b.y - a.y*b.x;
		return this;
	}
	/**
	 * cross product resulting with Euler Axis(Rotation Vector)
	 * 
	 * @param {*} a vector component on left side of cross
	 * @param {*} b vector component on right side of cross
	 * @returns 
	 */
	crosseuler(a,b) {
		this.x = a.y*b.z - a.z*b.y;
		this.y = a.z*b.x - a.x*b.z;
		this.z = a.x*b.y - a.y*b.x;
		const al = a.length;
		const bl = b.length;
		const cl = al*bl;
		if( cl ) {
			this.x /= cl;
			this.y /= cl;
			this.z /= cl;
			const l = this.length;
			const a  = Math.asin( l );
			this.x *= a;
			this.y *= a;
			this.z *= a;
		}
		return this;
	}
	get length() {
		return Math.sqrt( this.x*this.x + this.y*this.y + this.z*this.z );
	}
	normalize() {
		const len = this.length;
		if( len ) {
			this.x /= len;
			this.y /= len;
			this.z /= len;
		} else {
			this.x = this.y = this.z = 0;
		}
		return this;
	}
	static X = new Vector(1,0,0);
	static Y = new Vector(0,1,0);
	static Z = new Vector(0,0,1);
	equals(a) {
		const yes = ( this.x == a.x && this.y == a.y && this.z == a.z );
		if( !yes ) {
			// if they are near each other they can be equal...
			if( Math.abs(this.x-a.x)+Math.abs(this.y-a.y)+Math.abs(this.z-a.z) < 0.0000001 )
				return true;
		}
		return yes;
	}
}

//--------------------------------------------

class Ray {
	o = new Vector();
	n = new Vector();
	constructor( o, n ){
		if( o ) {
			this.o = o;
			this.n = n;
		}
	}
	set(opts ) {
		this.o.set( opts.o );
		this.n.set( opts.n );
		if( !opts.n.x && !opts.n.y && !opts.n.z )
			debugger;
		return this;
	}
	equals(a){
		return this.o.equals(a.o) && this.n.equals(a.n);
	}
}

//--------------------------------------------
function NearValue(n,m) {
	return Math.abs( n - m ) < 0.00001;
}
function Near(n,m) {
	return NearValue(n.x,m.x) && NearValue(n.y,m.y) && NearValue(n.z,m.z);
}
const paranoidIntersectionTest = 0;
const intersectionResult = {t1:0,t2:0};
function FindIntersectionTime(  s1,  o1, s2,  o2 )
{
	const na = (s1.x)
	const nb = (s1.y)
	const nc = (s1.z)

	const nd = (s2.x)
	const ne = (s2.y)
	const nf = (s2.z)	
	if( ( !na && !nb && !nc )||( !nd && !ne && !nf ) )
		return null;
	  
	let denoms = new Vector();
	let t1, t2, denom;

	const a = (o1.x);
	const b = (o1.y)
	const c = (o1.z)

	const d = (o2.x)
	const e = (o2.y)
	const f = (o2.z)

	
	denoms.crossproduct( s1, s2 ); // - (negative) result..
	denom = denoms.z;
	if( NearValue( denom,0 ) )
	{
		denom = denoms.y;
		if( NearValue( denom,0 ) )
		{
			denom = denoms.x;
			if( NearValue( denom, 0 ) )
			{
				//console.log( "Bad!-------------------------------------------\n" );
				return null;
			}
			else
			{
				t1 = ( ne * ( c - f ) + nf * ( e - b ) ) / denom;
				t2 = ( nb * ( c - f ) + nc * ( e - b ) ) / denom;
			}
		}
		else
		{
			t1 = ( nd * ( f - c ) + nf * ( a - d ) ) / denom;
			t2 = ( na * ( f - c ) + nc * ( a - d ) ) / denom;
		}
	}
	else
	{
		t1 = ( nd * ( b - e ) + ne * ( d - a ) ) / denom;
		t2 = ( na * ( b - e ) + nb * ( d - a ) ) / denom;
	}
	if( paranoidIntersectionTest ) {
		let R1 = new Vector(), R2 = new Vector();
		R1.addScaled( o1, s1, t1 );
		R2.addScaled( o2, s2, t2 );
		if( !Near(R1,R2) )
			return null;
	}

	intersectionResult.t2 = t2;
	intersectionResult.t1 = t1;
	return intersectionResult;
}

class LineSet extends Pool {
	constructor(parent) {
		super( parent, Line )
	}

}
// see WallMsg -- fields collect here, the line is chosen at the end of the message
class LineMsg {
}

class Line extends PoolMember{
	planeTilt = 0; // normal displacement per unit Z; shared by mated walls
	r = new Ray();
	from = -Infinity;
	#pFrom = new Vector();
	to = Infinity;
	#pTo = new Vector();
	#flags = { 
		updated : false
	}
	clone() {
		return localParseState.world.getLine( this );
	}	
	constructor( set, opts ) {
		super( set );
		opts && this.set(opts)
	}
	set dirty(val) {
		this.#flags.dirty = val;
		this.on( "update", val );
	}
	get dirty() {
		return this.#flags.dirty;
	}

	// must stringify through the stringifier it is handed -- the global JSOX.stringify
	// builds a separate one, whose reference paths would be rooted at this mirror
	// instead of at the document.
	static toJSOX( stringifier ) {
		if( !this.r.n.x&& !this.r.n.y &&!this.r.n.z ) {
			console.trace( "Line being sent with a normal that is 0 long...", this );
		}
		return stringifier.stringify( {id:this.id,r:this.r, t:this.to,f:this.from,planeTilt:this.planeTilt});
	}
	static fromJSOX( field,val ) {
		try {
			// collect onto the message; the line it describes is picked at the end,
			// since 'id' does not necessarily arrive first
			if( field ) {
				_debug_revive && console.log( "revive line field:", field );
				this[field] = val; // assign here; a returned falsy value would be dropped
				return undefined;
			}

			const line = ( this.id === undefined )
			           ? localParseState.world.getLine()          // no id sent; allocate
			           : localParseState.world.lineSet.getById( this.id );
			if( this.r !== undefined && this.r !== null ) line.r.set(this.r);
			// short names are what toJSOX emits; long ones appear in older payloads
			if( this.f    !== undefined ) line.from = this.f;
			if( this.t    !== undefined ) line.to   = this.t;
			if( this.from !== undefined ) line.from = this.from;
			if( this.to   !== undefined ) line.to   = this.to;
			if( this.planeTilt !== undefined ) line.planeTilt = this.planeTilt;
			return line;
		}catch(err) {
			console.log( "Line failure:", err );
		}
	}

	set( opts ) {
		let changed = false;
		if( opts instanceof Line ){
			if(this.planeTilt!==opts.planeTilt){this.planeTilt=opts.planeTilt;changed=true;}
			if( isNaN( opts.r.n.x ) ) {
				console.trace( "Found NaN");
			}
			if( !this.r.equals( opts.r ) ) {
				this.r.set( opts.r );
				changed = true;
			}
			if( this.from !== opts.from ) {
				this.from = opts.from;
				changed = true;
			}
			if( this.to !== opts.to ) {
				this.to = opts.to;
				changed = true;
			}
			if( changed ) {
				this.on( "update" );
			}
		}
		else if( opts.line && opts.line instanceof Line ){
			console.trace( "passed a wall to duplicate line maybe?", opts );
			this.r.set( opts.ray.r );
			this.from = opts.f;
			this.to = opts.t;
			return this;
		} 

		else if( "id" in opts ) { 
			if(opts.planeTilt!==undefined)this.planeTilt=opts.planeTilt;
			if( opts.id !== this.id ) throw new Error( "Mismatch ID");
			console.trace( "passed a thing that looks like a line maybe?", opts );
			this.r.set( opts.r );
			this.from = opts.f;
			this.to = opts.t;
		}else {
			this.r = opts.ray;
			if( "number" === typeof opts.from ) {
				this.from = opts.from;
				this.to = opts.to;
			}
			this.#flags.updated = true;
			this.on( "update" );
		}
		return this;
	}

	get ptFrom() {
		return this.#pFrom.addScaled( this.r.o, this.r.n, this.from );
	}
	get ptTo() {
		return this.#pTo.addScaled( this.r.o, this.r.n, this.to );
	}
	intersect( bEnd1, pLine2, bEnd2 )
	{
		const pLine1 = this;
		// intersects line1 with line2
		// if bEnd1 then update pLine1.to else pLine1.from
		// if bEnd2 then update pLine2.to else pLine2.from
		let r = FindIntersectionTime(  pLine1.r.n, pLine1.r.o
									 , pLine2.r.n, pLine2.r.o );
		console.log( "Result ", r );
		 if( !r )
		{
			console.log( "Intersect N<%g,%g,%g> O<%g,%g,%g> with N<%g,%g,%g> O<%g,%g,%g>", 
								pLine1.r.n.x, 
								pLine1.r.n.y, 
								pLine1.r.n.z, 
								pLine1.r.o.x, 
								pLine1.r.o.y, 
								pLine1.r.o.z, 
								pLine2.r.n.x, 
								pLine2.r.n.y, 
								pLine2.r.n.z, 
								pLine2.r.o.x, 
								pLine2.r.o.y, 
								pLine2.r.o.z );

			console.log( "End Flags: %d %d", bEnd1, bEnd2 );
		}
		if( r )
		{
			console.log( "SETtting", bEnd1, bEnd2 )
			if( bEnd1 ){
				console.log( "set line1 to:", r.t1 );
				pLine1.to = r.t1;
			}
			else{
				console.log( "set line1 from:", r.t1 );
				pLine1.from = r.t1;
			}
	
			if( bEnd2 ){
				console.log( "set line2 to:", r.t2 );
				pLine2.to = r.t2;
			}
			else{
				console.log( "set line2 from:", r.t2 );
				pLine2.from = r.t2;
			}
			return true;
		}
		else
		{
			// what to do if specified lines do not intersect?
			return false;
		}
	}

	static makeOpenLine( r ) {
		console.log( "Line needs r?", )
		return new Line( null, { ray:r, from:-Infinity, to:Infinity } );
	}
	
};


//--------------------------------------------

function ASSERT(e) {
	if( !e ) throw new Error( "Condition is false..");
}

class WallSet extends Pool {
	constructor(parent) {
		super( parent, Wall );
	}
}

// Fields collect here; the wall they belong to is chosen in Wall.fromJSOX once the
// whole message is in hand, since 'id' does not necessarily arrive first.
class WallMsg {
	end = null;
	end_at_end =false;
	start = null;
	start_at_end = false;
}

function sectorToJSOX(stringifier ) {
	return stringifier.stringify( this );
}


class Wall extends PoolMember{
	peelMate = null;
	#flags = {
		bUpdating : false, // set this while updating to prevent recursion..
		detached : false, // joined by joined FAR
		bSkipMate: false, // used when updating sets of lines - avoid double update mating walls
		dirty : true,
	};
	//#world = null;
	#sector = null;
	//name = null;
	line = null;
	into = null; // mate - to new sector

	start = null; // in same sector, mating wall
	start_at_end = false; // wall_at_start links from end of starting segment
	end = null; // in same sector, mating wall
	end_at_end = false;   // wall_at_end links from end of ending segment
	#from = new Vector();
	#to = new Vector();

	set(opts ) {
		if( opts.line ) {
			this.line = opts.line;
			this.#sector = opts.sector;

			return;
		}
		if( opts.mating ) {
			if( opts.mating.into ) {
				throw new Error( "Wall is alreadying mating another wall" );
			}
			this.into = opts.mating;
			opts.mating.into = this;
			this.line = this.into.line;
			this.#sector = this.into.#sector;
			return;			
		}
		//opts.world.addWall( this );	

		this.line = this.parent.getLine( { ray:opts.using } );	
		if( opts.start ) {
			if( opts.start.#sector )
				this.#sector = opts.start.#sector;
			if( opts.startAtEnd ) {
				ASSERT( opts.start.end === null )
				opts.start.end = this;
				opts.start.end_at_end = false;
			} else {
				ASSERT( opts.start.start === null )
				opts.start.start = this;
				opts.start.start_at_end = false;
			}
			this.start = opts.start;
			this.start_at_end = opts.startAtEnd;
			//console.log( "Do intersect line 1 start side.." );
			this.#from = this.line.ptFrom;
			this.#to = this.line.ptTo;
			this.line.intersect( false, this.start.line, opts.startAtEnd );
			//console.log( "Intersected lines:", this.line, this.start.line );
		}

		if( opts.end ) {
			if( opts.start.#sector )
				this.#sector = opts.start.#sector;
			if( opts.endAtEnd ) {
				ASSERT( opts.end.end === null )
				opts.end.end = this;
				opts.end.end_at_end = true;
			} else{
				ASSERT( opts.end.start === null )
				opts.end.start = this;
				opts.end.start_at_end = true;
			}
			this.end = opts.end;
			this.end_at_end = opts.endAtEnd;
			this.line.intersect( true, this.end.line,  opts.endAtEnd);
			console.log( "Intersected lines:", this.line, this.end.line );
		}else console.log( "Skipping second mating line" );

	}
	constructor( set, opts ) {
		super( set );
		if( opts ) this.set(opts);
	}

	update() {
		if( this.#flags.dirty ) {
			this.#from = this.line.ptFrom;
			this.#to = this.line.ptTo;
			this.#flags.dirty = false;
		}
	}
	next( fromEnd ) {		
		if( fromEnd[0] ) {
			const e = this.end;
			fromEnd[0] = ( e.start === this ); 
			return e;
		}
		const e = this.start;
		fromEnd[0] = (e.start === this);
		return this.start;	
	}
	get from() {
		if( this.#flags.dirty ) this.update();
		return this.line.ptFrom;
	}
	get dirty() {
		return this.#flags.dirty;
	}
	set dirty(val) {
		this.#flags.dirty = true;
	}
	get to() {
		if( this.#flags.dirty ) this.update();
		return this.line.ptTo;
	}
	set sector(val) {
		this.#sector = val;
	}
	get sector() {
		return this.#sector;
	}
	weld( wall ) {
		if( this === wall || this.sector === wall.sector || this.into || wall.into )
			throw new Error('Mark two unjoined walls in different sectors.');
		const distance = (a,b) => (a.x-b.x)**2 + (a.y-b.y)**2;
		const reverse = distance(this.from,wall.to)+distance(this.to,wall.from)
			< distance(this.from,wall.from)+distance(this.to,wall.to);
		// Preserve the remote endpoints of the second wall's neighbours while
		// bringing its endpoints onto the first wall in the nearest orientation.
		const start = reverse ? this.to : this.from;
		const end = reverse ? this.from : this.to;
		wall.line.r.o.add(start,end).scale(0.5);
		wall.line.r.n.sub(end,start);
		wall.line.from = -0.5; wall.line.to = 0.5;
		const changed = [];
		wall.updateMating(changed, false, true);
		if( reverse ) {
			[wall.start,wall.end] = [wall.end,wall.start];
			[wall.start_at_end,wall.end_at_end] = [wall.end_at_end,wall.start_at_end];
			for( const neighbour of [wall.start,wall.end] ) {
				if( neighbour.start === wall ) neighbour.start_at_end = !neighbour.start_at_end;
				if( neighbour.end === wall ) neighbour.end_at_end = !neighbour.end_at_end;
			}
		}
		wall.line = this.line;
		for( const edge of [this,wall] ) {
			if( edge.peelMate ) edge.peelMate.peelMate = null;
			edge.peelMate = null;
		}
		this.into = wall; wall.into = this;
		this.parent.on('topology');
		this.parent.on('update');
	}

	splitAlong(start,end) {
		const direction = new Vector().sub(end,start);
		const hit = FindIntersectionTime(direction,start,this.line.r.n,this.line.r.o);
		if( !hit || hit.t1 < 0 || hit.t1 > 1 ) throw new Error('The mark does not cross this wall.');
		return this.splitAt(new Vector().addScaled(start,direction,hit.t1));
	}

	splitAt(point) {
		const line = this.line;
		const n = line.r.n;
		const length2 = n.x*n.x+n.y*n.y+n.z*n.z;
		const t = ((point.x-line.r.o.x)*n.x+(point.y-line.r.o.y)*n.y+(point.z-line.r.o.z)*n.z)/length2;
		const fraction = (t-line.from)/(line.to-line.from);
		if( !Number.isFinite(fraction) || fraction <= 1e-6 || fraction >= 1-1e-6 )
			throw new Error('Mark the interior of the wall to split it.');
		const cut = new Vector().addScaled(line.r.o,n,t);
		if( new Vector().sub(cut,point).length > 1e-6 ) throw new Error('Split point is not on the wall.');
		const from = line.from, to = line.to;
		const origin = new Vector().set(line.r.o);
		const secondLine = this.parent.getLine({ray:new Ray(
			new Vector().addScaled(origin,n,(t+to)/2),new Vector().set(n)),from:(t-to)/2,to:(to-t)/2});
		secondLine.planeTilt=line.planeTilt;
		line.r.o.addScaled(origin,n,(from+t)/2);
		line.from = (from-t)/2; line.to = (t-from)/2;
		const insert = wall => {
			const next = this.parent.getWall({line:secondLine,sector:wall.sector});
			next.start = wall; next.start_at_end = true;
			next.end = wall.end; next.end_at_end = wall.end_at_end;
			if( next.end.start === wall ) next.end.start = next;
			else if( next.end.end === wall ) next.end.end = next;
			wall.end = next; wall.end_at_end = false;
			wall.sector.dirty = true;
			return next;
		};
		const second = insert(this);
		if( this.into ) {
			const secondMate = insert(this.into);
			second.into = secondMate; secondMate.into = second;
		}
		this.parent.on('topology');
		this.parent.on('update');
		return second;
	}
	countWalls() {
		let pCur = this;
		let priorend = [true];
		let r = 0;
		do
		{
			r++;
			pCur = pCur.next(priorend)
		}while( pCur != this );
		return r;
	}
	
	/**
	 * splits a wall from the wall it's `into` associated with.
	 * @returns 
	 */
	gap(  )  // splitWall
	{
		let other;
		other = this.into;
		if( !other )
			return;
		// duplicate line instance, and split into.
		other.line = this.parent.lineSet.get( this.line );

		other.into = null;
		this.into = null;
	}

	peel() {
		if( !this.into ) throw new Error('This wall is not joined.');
		const other = this.into;
		this.gap();
		this.peelMate = other; other.peelMate = this;
		this.parent.on('topology');
		this.parent.on('update');
	}

	peelEndpointPinned(atEnd) {
		if( !this.peelMate ) return false;
		const queue = [[this,atEnd]], seen = new Set();
		while( queue.length ) {
			const [wall,end] = queue.pop();
			if( wall === this.peelMate && end === atEnd ) return true;
			const key = `${wall.id}:${end}`;
			if( seen.has(key) ) continue;
			seen.add(key);
			const neighbour = end ? wall.end : wall.start;
			if( neighbour ) queue.push([neighbour,end ? wall.end_at_end : wall.start_at_end]);
			if( wall.into ) queue.push([wall.into,end]);
		}
		return false;
	}

	/**
	 * gaps any walls that are to the side of this wall.
	 */
	splitNear( ) // splitnearwalls
	{
		// this could very well be... a split of other near walls
		// which would hmm.. how to track down these elusive near walls...

		let start;
		//this.parent.wallSet.get( )
		if( ( start = this.start ) &&
			start.into )
		{
			if( this.flags.wall_start_end )
			{
				if( start.end != this )
					Log1( "We're confused about linkings... %d", __LINE__ );
				else
				{
					const into = start.into.end;
					if( into && into.into )
						into.gap();
				}
			}
			else
			{
				if( start.start != this )
					Log1( "We're confused about linkings... %d", __LINE__ );
				else
				{
					const into = start.into.start;
					if( into && into.into )
						into.gap();
				}
			}
		}
		if( ( start = this.end ) &&
			start.into )
		{
			if( this.flags.wall_end_end )
			{
				if( start.end != this )
					Log1( "We're confused about linkings... %d", __LINE__ );
				else
				{
					const into = start.into.end;//GetSetMember( WALL, &world.walls, split );
					if( into && startinto.into )
						into.gap();
				}
			}
			else
			{
				if( start.start != this )
					Log1( "We're confused about linkings... %d", __LINE__ );
				else
				{
					const into = start.into.start;//GetSetMember( WALL, &'world'.walls, split );
					if( into && into.into )
						into.gap();
				}
			}
		}
	}

	addConnectedSector( offset )
	{
		const wall = this;
		const previousMate = wall.into;
		if( previousMate ) wall.gap();
		const world = this.parent;
		const normal = new Vector().crossproduct( Vector.Z, wall.line.r.n ).normalize();
		const midpoint = new Vector().add( wall.from, wall.to ).scale( 0.5 );
		if( wall.sector.contains( new Vector().addScaled( midpoint, normal, 0.001 ) ) ) normal.scale( -1 );
		const mate = world.getWall( { line: wall.line } );
		const sector = world.getSector( { firstWall: mate, normal: Vector.Z } );
		sector.texture = wall.sector.texture;
		sector.floorHeight = wall.sector.floorHeight;
		sector.ceilingHeight = wall.sector.ceilingHeight;
		mate.into = wall;
		wall.into = mate;
		const side1 = world.getWall( { start: mate, startAtEnd: true, using: new Ray( new Vector().set( wall.to ), new Vector().set( normal ) ) } );
		const side2 = world.getWall( { start: mate, startAtEnd: false, using: new Ray( new Vector().set( wall.from ), new Vector().set( normal ) ) } );
		const outer = world.getWall( { start: side1, startAtEnd: true, end: side2, endAtEnd: true,
			using: new Ray( new Vector().addScaled( wall.line.r.o, normal, offset ), new Vector().set( wall.line.r.n ) ) } );
		sector.r.o.addScaled( midpoint, normal, offset / 2 );
		sector.checkWalls();
		if( previousMate ) outer.weld(previousMate);
		return outer;
	}

	insertConnectedSector( wall, offset )
	{
		let pls;
		let lastwall;
		let new_wall;
		let other_wall;
		let ps;
		let o = new Vector(), n = new Vector();
	
		wall.splitNear();

		pls = wall.line;
		other_wall = wall.into;
	
		ps = this.parent.sectorSet.get();
		/*
		{
		char name[20];
		sprintf( name, "%d", SectorIDs++ );
		ps.name = GetName( &world.names, name );
		}
		*/
		//ps.iWorld = iWorld;
		//pls.refcount--; // gets incrementd in - but it's not really new...

		new_wall  = this.parent.wallSet.get( { start:null, end:null, startAtEnd:true, endAtEnd:true, using:wall.line } );
		new_wall.sector = ps;

		ps.wall  = new_wall;
		ps.texture = wall.sector.texture;
		ps.floorHeight = wall.sector.floorHeight;
		ps.ceilingHeight = wall.sector.ceilingHeight;

		new_wall.into = iWall;
		wall.into	 = new_wall;
	
		n.crossproduct( VectorConst_Z, pls.r.n );
		n.normalize( );
		o.add( n, pls.r.o );
		if( sector.contains( o ) )
			scale( n, n, -1 );
	
		o.addscaled( pls.r.o, pls.r.n, pls.dTo );
		this.parent.wallSet.get( { start:new_wall, end:null, startAtEnd:true, endAtEnd:false, using:{o, n} } );
		//CreateWall( iWorld, iSector, new_wall, TRUE, INVALID_INDEX, FALSE, o, n );
	
		o.addscaled( pls.r.o, pls.r.n, pls.dFrom );
		this.parent.wallSet.get( { start:new_wall, end:null, startAtEnd:false, endAtEnd:false, using:{o, n} } );
		//CreateWall( iWorld, iSector, new_wall, FALSE, INVALID_INDEX, FALSE, o, n );
	
		pls = this.parent.lineSet.get( wall.line );
		// scale give it some substanstial offset...
		pls.r.o.addscaled( pls.r.o, n, offset );
		lastwall = this.parent.wallSet.get( { start:new_wall.start, end:new_wall.end, startAtEnd:true, endAtEnd:true, using:pls } );

		lastwall.into   = wall.into;
		other_wall.line	  = lastwall.line;
		pls = other_wall.line;
		other_wall.into = lastwall;

		//UpdateMatingLines( iWorld, iLastWall, FALSE, FALSE );
	
		////ComputeSectorPointList( iWorld, lastwall.iSector, NULL );
		////ComputeSectorOrigin( iWorld, lastwall.iSector );

		//MarkSectorUpdated( iWorld, lastwall.iSector );

		lastwall.sector.r.n.set( VectorConst_Y );
	
		return lastwall;
	}


	updateMating( walls, bLockSlope, bErrorOK ){
		//PWORLD world = GetSetMember( WORLD, &g.worlds, iWorld );
		const result = {
			status : true
		};
		
		const pWall = this;
		//console.log( "update mating walls to : ", "lock:", bLockSlope, "bErrorOK",bErrorOK,"wall:", JSOX.stringify( pWall, null, '\t' ), walls );
		
		function UpdateResult(r) {				 
			if( !r ) console.log( "Failing update at : updateResult updateMatin" ); 
			//console.log( "posting update for wall...", wall );
			if( r )
				if( !walls.find( w=>w===wall )) walls.push( wall );
			
			wall.#flags.bUpdating = false;  
			result.status = result.status && r;
			return result; 
		}
		
		var pls = this.line;
		var AdjustPass = 0;
		let pStart, pEnd;
		let ptStart, ptEnd;
		let lsStartSave, lsEndSave;
		let ptOther = new Vector();
		let ptOther2 = new Vector();
		bErrorOK = true; // DUH! 

		// this wall moved, so for all mating lines, update this beast.
		if( this.#flags.bUpdating )
			return true; // this is okay - we're just looping backwards.
	
		this.#flags.bUpdating = true;
		_debug_mating_update && console.log( "updateMating(1)", this.id, this.line.id, this.line );
		//Log( "updateMating("STRSYM(__LINE__)")" );
	
		if( this.countWalls( ) < 4 )
		{
			// with a triangular configuration it looks like peers intersect
			bErrorOK = true;
		}
	
		//Log( "updateMating("STRSYM(__LINE__)")" );
		const wall = this;
		if( !bLockSlope )
		{
			let plsStart, plsEnd;
			let redo = true;
			while(redo){
				redo = false;
				ptStart = wall.line.ptFrom;
				if( isNaN( ptStart.x ) ){
					console.trace( "Wall from is already bad.", ptStart, wall.line );
				}
				ptEnd = wall.line.ptTo;
			//Readjust:   
				pStart = wall.start;
				pEnd = wall.end;
				//console.log( "(1)start, end : ", pStart.id, pEnd.id );
				plsStart = pStart.line;
				plsEnd = pEnd.line;
				_debug_mating_update && console.log( "walls start:", plsStart.id, plsStart, plsEnd.id, plsEnd )
				lsStartSave = new Line( { line:pStart.line} );
				lsEndSave = new Line( {line:pEnd.line} );
				// check opposite any other walls other than those 
				// directly related for.. intersection with this line
				// which I intended to move.
				if( !bErrorOK )
				{
					let pCur = pWall;
					let plsCur;
					let priorend = [true];
					let r;
					do
					{
						plsCur =  pCur.line;
						if( pCur != pStart &&
							pCur != pWall &&
							pCur != pEnd )
						{
							if( r = FindIntersectionTime(  pls.r.n, pls.r.o
								, plsCur.r.n, plsCur.r.o ) )
							{
								if( r.t1 >= pls.from && r.t1 <= pls.to &&
									r.t2 >= plsCur.from && r.t2 <= plsCur.to )
									return UpdateResult( false );
							}
						}
						pCur = pCur.next(priorend)
					}while( pCur != pWall );
				}
		
				_debug_mating_update && console.log( "updateMating(2)", plsStart.ptFrom, new Error().stack.split('\n')[1].trim()  );
				if( pWall.start_at_end )
				{
					//console.log( "111111111111111111111111111111111111" );
					// compute start point..
					if( !pStart.#flags.bUpdating )
					{
						// compute original end of this line
						ptOther.set(  pWall.start.to );
						// if original end != new end 
						if( !Near( ptOther, ptStart ) ) 
						{

							ptOther.set(  pWall.start.from );

							plsStart.from = -0.5;
							plsStart.to = 0.5;

							plsStart.r.o.set( ptOther2.add( ptStart, ptOther ).scale( 0.5 ) );
							plsStart.r.n.set( ptOther.sub( ptStart, ptOther ) );
							
							if( !ptOther.x && !ptOther.y && !ptOther.z ) debugger;
							//DrawLineSeg( plsStart, Color( 0, 0, 255 ) );
							walls.push( pStart );
							if( pStart.into )
							{
								pStart.#flags.bUpdating = true;
								if( !pStart.into.updateMating( walls, false/*bLockSlope*/, bErrorOK ) )
								{
									pStart.#flags.bUpdating = false;
									plsStart.set( lsStartSave );
									return UpdateResult( false );
								}
								pStart.#flags.bUpdating = false;
							}
						}
					}
				}
				else  // ( !pWall.start_at_end )
				{
					//console.log( "22222222222222222222222222222222222222222" );
					// compute end point..
					if( !pStart.#flags.bUpdating )
					{
						// compute original end of this line
						ptOther.set(  wall.start.from );
						// if original end != new end 
						_debug_mating_update && console.log( "HERE:", plsStart.id, plsStart, ptOther, ptStart )
						if( !Near( ptOther, ptStart ) )
						{
							ptOther.set(  pWall.start.to );

							plsStart.from = -0.5;
							plsStart.to = 0.5;
							ptOther2.add( ptOther, ptStart ).scale( 0.5 );

							plsStart.r.o.set( ptOther2 )
							ptOther.sub( ptOther, ptStart )

							plsStart.r.n.set( ptOther );

							walls.push( pStart );
							if( pStart.into )
							{
								pStart.#flags.bUpdating = true;
								if( !pStart.into.updateMating( walls, false/*bLockSlope*/, bErrorOK ) )
								{
									pStart.flags.bUpdating = false;
									plsStart.set( lsStartSave );
									return UpdateResult( false );
								}
								pStart.#flags.bUpdating = false;
							}
						}
						else
						{
							//Log( "Points were the same?!" );
						}
					}
				}
				//Log( "updateMating("STRSYM(__LINE__)")" );
				if( pWall.end_at_end )
				{
					//console.log( "333333333333333333333333333333333" );
					if( !pEnd.#flags.bUpdating )
					{
						// compute original end of this line
						ptOther.set(  pWall.end.to );
						// if original end != new end 
						if( !Near( ptOther, ptEnd ) )
						{

							ptOther.set( pWall.end.from );

							plsEnd.from = -0.5;
							plsEnd.to = 0.5;

							ptOther2.add( ptOther, ptEnd ).scale( 0.5 );

							plsEnd.r.o.set( ptOther2 )
							ptOther.sub( ptEnd, ptOther );
							if( !ptOther.x && !ptOther.y && !ptOther.z ) debugger;
							_debug_mating_update && console.log( "So this should have a NaN?", ptOther );
							plsEnd.r.n.set( ptOther );
							//DrawLineSeg( plsEnd, Color( 0, 0, 255 ) );
							walls.push( pEnd );
							if( pEnd.into )
							{
								pEnd.#flags.bUpdating = true;
								if( !pEnd.into.updateMating( walls, false/*bLockSlope*/, bErrorOK ) )
								{
									pEnd.#flags.bUpdating = false;
									plsStart.set( lsStartSave );
									plsEnd.set( lsEndSave );
									return UpdateResult( false );
								}   
		
								pEnd.#flags.bUpdating = false;
							}
						}
					}
				}
				else	//(!pWall.end_at_end)
				{
					// compute end point
					//console.log( "44444444444444444444444444444444" );
					if( !pEnd.#flags.bUpdating )
					{
						// compute original end of this line
						ptOther.set(  pWall.end.from );

						// if original end != new end 
						if( !Near( ptOther, ptEnd ) )
						{
							// so end is opposite
							ptOther.set( pWall.end.to );
							
							plsEnd.from = -0.5;
							plsEnd.to = 0.5;

							plsEnd.r.o.set( ptOther2.add( ptOther, ptEnd ).scale( 0.5 ) )

							ptOther.sub( ptOther, ptEnd );
							if( !ptOther.x && !ptOther.y && !ptOther.z ) debugger;
							plsEnd.r.n.set( ptOther );
							

							//DrawLineSeg( plsEnd, Color( 0, 0, 255 ) );
							walls.push( pEnd );
							if( pEnd.into )
							{
								pEnd.#flags.bUpdating = true;
								if( !pEnd.into.updateMating( walls, false/*bLockSlope*/, bErrorOK ) )
								{
									pEnd.#flags.bUpdating = false;
									plsStart.set( lsStartSave );
									plsEnd.set( lsEndSave );
									return UpdateResult( false );
								}
								pEnd.#flags.bUpdating = false;
							}
						}
					}
				}
				// check to see if we crossed the mating lines..
				// if so - uncross them.
				//Log( "updateMating("STRSYM(__LINE__)")" );
				if( !bErrorOK )
				{
					let r;
					if( r = FindIntersectionTime( plsStart.r.n, plsStart.r.o
						, plsEnd.r.n, plsEnd.r.o ) &&
						r.t1 >= plsStart.from && r.t1 <= plsStart.to && 
						r.t2 >= plsEnd.from && r.t2 <= plsEnd.to  )
					{
						let tmp;
						if( AdjustPass++ )
						{
							console.log( "We're dying!" );
							return UpdateResult( false );
						}
						tmp = pWall.start_at_end;
						pWall.start_at_end = pWall.end_at_end;
						pWall.end_at_end = tmp;
		
						{
							let i = pWall.end;
							pWall.end = pWall.start;
							pWall.start = i;
						}
		
						if( pEnd.start == wall )
							pEnd.start_at_end = !pEnd.start_at_end;
						else
							pEnd.end_at_end = !pEnd.end_at_end;
		
						if( pStart.start == wall )
							pStart.start_at_end = !pStart.start_at_end;
						else
							pStart.end_at_end = !pStart.end_at_end;
						redo = true;
						continue;
						//goto Readjust;
					}


					// need to find some way to limit.. what happens when
					// lines become concave.. how do I detect that simply?
					//
					if( r = FindIntersectionTime( plsStart.r.n, plsStart.r.o
						, plsEnd.r.n, plsEnd.r.o ) &&
						( ( r.t2 >= plsEnd.from && r.t2 <= plsEnd.to ) || 
						( r.t1 >= plsStart.from && r.t1 <= plsStart.to ) )  )
					{
						// if either segment intersects the other during itself..
						// then this is an invalid update.. 
						plsStart.set( lsStartSave );
						plsEnd.set( lsEndSave );
						return UpdateResult( false );
					}
					// this is still insufficient.. and should continue to check
					// remaining segments..
				}
				//Log( "updateMating("STRSYM(__LINE__)")" );

				this.#sector.dirty = true;
				//ComputeSectorPointList( iWorld, pWall.iSector, NULL );
				//ComputeSectorOrigin( iWorld, pWall.iSector );
				
				//MarkSectorUpdated( iWorld, pWall.iSector );
			}
		}
		else
		{
			let plsStart, plsEnd;
			// handle updates but keep constant slope on mating lines..
			// check intersect of current with every other line in the
			// sector - prevents intersection of adjoining
			pStart = pWall.start;
			pEnd =  pWall.end ;
			//console.log( "(1)start, end : ", pStart.id, pEnd.id );
			plsStart = pStart.line;
			plsEnd = pEnd.line;
			{
				let pCur = pWall;
				let plsCur;
				let priorend = [true];
				let r;
				do
				{
					plsCur = pCur.line;
					if( pCur != pStart &&
						pCur != pWall &&
						pCur != pEnd )
					{
						if( r = FindIntersectionTime( pls.r.n, pls.r.o
							, plsCur.r.n, plsCur.r.o ) )
						{
							if( r.t1 >= pls.from && r.t1 <= pls.to &&
								r.t2 >= plsCur.from && r.t2 <= plsCur.to )
								return UpdateResult( false );
						}
					}
					pCur = pCur.next(priorend);
				}while( pCur != pWall );
			}
	
			{
				let r;
				// sigh - moved line.. update end factors
				// of intersecting lines..
				if( r = FindIntersectionTime( pls.r.n, pls.r.o
					, plsStart.r.n, plsStart.r.o ) )
				{
					pls.from = r.t1;
					if( pWall.start_at_end )
						plsStart.to = r.t2;
					else
						plsStart.from = r.t2;
					pWall.start.updateMating( walls, false, true );
				}
				else
				{
					console.log( "Failed to intersect wall with iWallStart %s(%d)", "classes.mjs",0);
					return UpdateResult( false );
				}
	
				if( r = FindIntersectionTime( pls.r.n, pls.r.o
					, plsEnd.r.n, plsEnd.r.o ) )
				{
					pls.to = r.t1;
					if( pWall.end_at_end )
						plsEnd.to = r.t2;
					else
						plsEnd.from = r.t2;
					pWall.end.updateMating( walls, false, true );
				}
				else
				{
					console.log( "Failed to intersect wall with iWallStart %s(%d)", "classes.mjs",0 );
					return UpdateResult( false );
				}
			}
		}
		if( pWall.into )
		{
			// only the orogiinal slopes can be locked..
			// the mating sector might have to move his wall slope.
			if( !pWall.into.updateMating( walls, false /*bLockSlope*/, bErrorOK ) )
				return UpdateResult( false );
		}
		// posts line update too.
		//ServerBalanceALine( iWorld, pWall.iLine );
		//ServerBalanceALine( iWorld, pStart.iLine );
		//ServerBalanceALine( iWorld, pEnd.iLine );
		pWall.#sector.dirty = true;
		return UpdateResult( true );
	
	}

	moveSlopeLocked(x,y) {
		const line = this.line;
		const origin = new Vector().set(line.r.o);
		origin.x += x; origin.y += y;
		const edits = [];
		const affected = new Set();
		for( const atEnd of [false,true] ) {
			// A vertex can belong to multiple sectors. Follow joins around the
			// vertex so all copies receive the same intersection and bounds.
			const queue = [[this,atEnd]], seen = new Set(), vertex = [];
			while(queue.length) {
				const [wall,end] = queue.pop(), key = `${wall.id}:${end}`;
				if(seen.has(key)) continue;
				seen.add(key); vertex.push([wall,end]);
				const neighbour = end ? wall.end : wall.start;
				if(neighbour) queue.push([neighbour,end ? wall.end_at_end : wall.start_at_end]);
				if(wall.into) queue.push([wall.into,end]);
			}
			let point = null;
			for( const [wall] of vertex ) {
				if(wall.line === line) continue;
				const other = wall.line;
				const intersection = FindIntersectionTime(line.r.n,origin,other.r.n,other.r.o);
				if(intersection) { point = new Vector().addScaled(origin,line.r.n,intersection.t1); break; }
			}
			// Collinear split segments keep their existing virtual endpoint.
			point ||= new Vector().set(atEnd ? this.to : this.from);
			if(this.peelEndpointPinned(atEnd) && !Near(point,atEnd ? this.to : this.from)) return false;
			for( const [wall,end] of vertex ) {
				const ray = wall.line.r, o = wall.line === line ? origin : ray.o;
				const n = ray.n, length2 = n.x*n.x+n.y*n.y+n.z*n.z;
				if(!length2) return false;
				const t = ((point.x-o.x)*n.x+(point.y-o.y)*n.y+(point.z-o.z)*n.z)/length2;
				if(!Number.isFinite(t) || !Near(new Vector().addScaled(o,n,t),point)) return false;
				edits.push({line:wall.line,end,t}); affected.add(wall);
			}
		}
		// Commit together: an incompatible junction must not leave half a move.
		line.r.o.set(origin);
		for(const edit of edits) edit.line[edit.end ? 'to' : 'from'] = edit.t;
		for(const wall of affected) {
			wall.sector.dirty = true;
			wall.line.on('update',wall.line);
		}
		return true;
	}

	move( x, y, lock ) {
		if(lock) return this.moveSlopeLocked(x,y);
		const pinStart = this.peelEndpointPinned(false), pinEnd = this.peelEndpointPinned(true);
		if( pinStart && pinEnd ) return;
		if( pinStart ) return this.setEnd(x,y,false,lock);
		if( pinEnd ) return this.setStart(x,y,lock,false);
		this.line.r.o.x += x;
		this.line.r.o.y += y;
		
		const walls = [];		
		this.updateMating( walls, lock, false );
		for( let wall of walls )
			wall.line.on("update", wall.line );
	}

	turn( x, y, lock ) {
		if( this.peelEndpointPinned(false) || this.peelEndpointPinned(true) ) return;
		this.line.r.n.x += x;
		this.line.r.n.y += y;
		const walls = [];		
		this.updateMating( walls, lock, false );
		this.line.on("update", this.line );
		for( let wall of walls )
			wall.line.on("update", wall.line );

	}

	setStart(x,y, mateLock, lock){
		// Peel pins an endpoint to its connected junction, not to world space.
		// Direct endpoint edits move that junction through updateMating; the
		// origin/turn operations separately prevent tearing a pinned end away.
		const startWas = this.from;
		const endWas = this.to;
		if( lock ) {
			const newX = startWas.x + x;
			const newY = startWas.y + y;
			const newZ = startWas.z + 0;

			//this.line.r.o.x = (newX + endWas.x)/2
			//this.line.r.o.y = (newY + endWas.y)/2
			//this.line.r.o.z = (newZ + endWas.z)/2
			//this.line.from = -0.5;
			//this.line.to = 0.5;
			this.line.r.n.x = this.line.r.o.x - newX;
			this.line.r.n.y = this.line.r.o.y - newY;
			this.line.r.n.z = this.line.r.o.z - newZ;

		} else {
			const newX = startWas.x + x;
			const newY = startWas.y + y;
			const newZ = startWas.z + 0;

			this.line.r.o.x = (newX + endWas.x)/2
			this.line.r.o.y = (newY + endWas.y)/2
			this.line.r.o.z = (newZ + endWas.z)/2
			this.line.from = -0.5;
			this.line.to = 0.5;
			this.line.r.n.x = endWas.x - newX;
			this.line.r.n.y = endWas.y - newY;
			this.line.r.n.z = endWas.z - newZ;
		}
		const walls = [];		
		if( this.updateMating( walls, mateLock, false ) ) {
		//console.log( "Update list:", walls.length );
		for( let wall of walls ) {
			//console.log( "Sending wall ", wall.id );
			wall.line.on("update", wall.line );
		}
		}
		//console.log( "LINE RESULT after:", this.line.r, this.line );

	}
	setEnd(x,y, lock, mateLock){
		const startWas = this.from;
		const endWas = this.to;
		if( lock ) {
			const newX = endWas.x + x;
			const newY = endWas.y + y;
			const newZ = endWas.z + 0;

			//this.line.r.o.x = (newX + endWas.x)/2
			//this.line.r.o.y = (newY + endWas.y)/2
			//this.line.r.o.z = (newZ + endWas.z)/2
			//this.line.from = -0.5;
			//this.line.to = 0.5;
			this.line.r.n.x = newX - this.line.r.o.x;
			this.line.r.n.y = newY - this.line.r.o.y;
			this.line.r.n.z = newZ - this.line.r.o.z;

		} else {

			const newX = endWas.x + x;
			const newY = endWas.y + y;
			const newZ = endWas.z + 0;

			this.line.r.o.x = (startWas.x + newX)/2
			this.line.r.o.y = (startWas.y + newY)/2
			this.line.r.o.z = (startWas.z + newZ)/2
			this.line.from = -0.5;
			this.line.to = 0.5;
			this.line.r.n.x = newX - startWas.x;
			this.line.r.n.y = newY - startWas.y;
			this.line.r.n.z = newZ - startWas.z;
		}
		const walls = [];		
		if( this.updateMating( walls, mateLock, false ) ){
			//console.log( "Update list2:", walls.length );
			walls.forEach( wall=>wall.line.on("update", wall.line ) )
		}

	}

	static fromJSOX( field,val ) {
		// `this` is the WallMsg being filled. Collect first: the fields arrive in the
		// encoder's order, so the wall this message describes can only be identified
		// once 'id' has been seen along with everything else.
		if( field ) {
			_debug_revive && console.log( "revive wall field:", field, val );
			this[field] = val; // assign here; a returned falsy value would be dropped
			return undefined;
		}

		const wall = ( this.id === undefined )
		           ? localParseState.world.getWall()             // no id sent; allocate
		           : localParseState.world.wallSet.getById( this.id );

		// a nested message may not have been finalized yet; take its subject if so
		const of = v => v; // Keep forward references until the world is complete.

		if( this.end          !== undefined ) wall.end          = of( this.end );
		if( this.start        !== undefined ) wall.start        = of( this.start );
		if( this.line         !== undefined ) wall.line         = of( this.line );
		if( this.into         !== undefined ) wall.into         = this.into;
		if( this.peelMate     !== undefined ) wall.peelMate     = this.peelMate;
		if( this.end_at_end   !== undefined ) wall.end_at_end   = this.end_at_end;
		if( this.start_at_end !== undefined ) wall.start_at_end = this.start_at_end;
		return wall;
	}

	static toJSOX(stringifier) {
		//console.log( "wasn't a static interface:", this );
		return this.toJSOX(stringifier);
	}

	toJSOX(stringifier) {
		const keys = Object.keys( this );
		keys.push( "id" );
		const mirror = {};
		for( let key of keys ) mirror[key] = this[key];
		//console.log( "Stringify wall mirror:", mirror );
		return stringifier.stringify( mirror );
	}

	
}


//--------------------------------------------

class SectorSet extends Pool {
	constructor(parent) {
		super( parent, Sector );
	}
}

// see WallMsg -- fields collect here, the sector is chosen at the end of the message
class SectorMsg {
}


class Sector extends PoolMember{
	floorHeight = 0;
	ceilingHeight = 3;
	#flags = {
		bBody : false,
	 	bStaticBody : false,
		bOpenShape : false, // should be drawn with lines not filled polygons (line/curve)
		dirty : false,
	};
	name = null;
	wall = null;
	r = new Ray();
	texture = null;
   	#world = null;

	// processed point list..
	#pointlist = [];
	#facet = null;
	#set = null;

	set dirty(val) {
		this.#flags.dirty = val;
		this.on( "update", val );
	}
	get dirty() {
		return this.#flags.dirty;
	}
	set(opts ) {
		if( "r" in opts ) {
			this.r.set( opts.r );
		}
		if(opts.floorHeight !== undefined) this.floorHeight=opts.floorHeight;
		if(opts.ceilingHeight !== undefined) this.ceilingHeight=opts.ceilingHeight;
		if( "id" in opts ) {
			if( this.name === null ) this.name = null;
			else this.name = this.parent.names[this.name];
			this.#flags.dirty = true;
			return;
		}
		if( "undefined" !== typeof opts.normal ) {
			this.r.n.x = opts.normal.x;
			this.r.n.y = opts.normal.y;
			this.r.n.z = opts.normal.z;
		}
		if( !opts.firstWall ) 
			;//throw new Error( "Sector initialization requires a wall.");
		else ( this.wall = opts.firstWall ).sector = this;
	}
	constructor( set, opts  ) {
		super( set );
		{
			this.#set = set;
			if( opts ) {
				this.set( opts ); // set set set and #set - great naming scheme.
				if( "undefined" !== typeof opts.x ) {
					this.r.o.x = opts.x;
					this.r.o.y = opts.y;
				}
			}
		}
	}
	has( wall ) {
		const start = this.wall;
		let test = start;
		let fromEnd = [true];
		do {
			if( wall === test ) return true;
			test = test.next(fromEnd);
		}while( test !== start );
	}
	static toJSOX() {
		// right now only the ogrigin changes
		// but we don't want to send everything chagnes all the time?
		// this should be .call(this)ed with this...
		return JSOX.stringify( {id:this.id
			, r:this.r
			, t:this.texture&&this.texture.id
			, n:this.name&&this.name.id
			, w:this.wall&&this.wall.id
		} );
	}
	checkWalls() {
		const _debug = false;
		const start = this.wall;
		let check = this.wall;
		const priorEnd = [false];
		do {
			const p1 = check.line.ptFrom;
			const p2 = check.line.ptTo;
			let e1, e2;
			if( check.start_at_end ) {
				_debug && console.log( "using end of start" );
				e1 = check.start.line.ptTo;
			}else {
				_debug && console.log( "using start of start" );
				e1 = check.start.line.ptFrom;
			}
			if( check.end_at_end ) {
				_debug && console.log( "using end of end" );
				e2 = check.end.line.ptTo;
			}else{
				_debug && console.log( "using start of end" );
				e2 = check.end.line.ptFrom;
			}
			_debug && console.log( "Wall:", check.line.ptFrom, check.line.ptTo );
			_debug && console.log( "Start:", check.start.line.ptFrom, check.start.line.ptTo );
			_debug && console.log( "End:", check.end.line.ptFrom, check.end.line.ptTo );
			_debug && console.log( "First check", check, p1, p2, e1, e2 );

			if( !Near( p1, e1 ) ) throw new Error( "wall start is not mated correctly:"+ check.id + ";"+  check 
					 + '\nP1:' + (p1)
					 + '\nE1:' + (e1)
                + "\nOther:" + check.end.id
				);
			if( !Near( p2, e2 ) ) throw new Error( "wall end is not mated correctly:"+ check.id + ";"+ ( check ) 
					 + '\nP2:' + (p2)
					 + '\nE2:' + (e2)
                + "\nOther:" + check.end.id
				);
			check = check.next(priorEnd);
		} while( check != start );
	}
	#ComputePointList() {
		const temp = new Vector();
		let plsCur;
		let npoints = 0;
		let pStart, pCur;
		let pt;
		let priorend = [true];

		pCur = pStart = this.wall;
		do
		{	
			plsCur = pCur.line;//
			if( priorend[0] )
				pt = plsCur.ptTo;
			else
				pt = plsCur.ptFrom;
			temp.sum( pt );
			npoints++;
			pCur = pCur.next( priorend );
		}while( pCur != pStart && pCur );

		temp.scale( 1.0 / npoints );
		this.r.o.set( temp );

	}
	get points() {
		if( this.#flags.dirty ) this.#ComputePointList()
		return this.#pointlist;
	}
	get origin() {
		if( this.#flags.dirty ) this.#ComputePointList()
		return this.r.o;
	}

	contains( p )
	{
		// this routine is perhaps a bit excessive - if one set of 
		// bounding lines is found ( break; ) we could probably return true
		let pStart, pCur;
		const norm = new Vector();
		let plsCur;
		let even = 0, odd = 0;
		let priorend = [true];
		const pSector = this;
		pCur = pStart = pSector.wall;
		//lprintf( "------ SECTOR %d --------------", n );
		if( Near( p, this.r.o ) )
		{
			//lprintf( ".." );
			return true;
		}
		norm.sub( p, this.r.o );
		do
		{
			plsCur = pCur.line;
			const r = FindIntersectionTime( norm, this.r.o
				, plsCur.r.n, plsCur.r.o );
			if( r )
			{
			
				// if T1 < 1.0 or T1 > -1.0 then the intersection is not
				// beyond the end of this line..  which I guess if the origin is skewed
				// then one end or another may require success at more than the distance
				// from the origin to the line..
				//Log4( "Intersected at %g %g %g . %g", T1, T2,
				//	  plsCur.from, plsCur.to );
				if( ( r.t2 >= plsCur.from && r.t2 <= plsCur.to )
				   || ( r.t2 >= plsCur.to && r.t2 <= plsCur.from ) )
				{
					if( r.t1 > 1.0 )
						even = 1;
					else if( r.t1 < -1.0 ) // less than zero - that's the point of the sector origin..
						odd = 1;
					if( even && odd ) return true;
				}
			}
			pCur = pCur.next( priorend );
		}while( pCur !== pStart );
		return false;
	}

	findWall( n, o )
	{
		let pStart, pCur;
		let priorend = [true];

		pCur = pStart = this.wall;
		//Log( "------- FindIntersectingWall ------------ " );
		do
		{
			let plsCur = pCur.line;
			let r;
			if( r = FindIntersectionTime( n, o
				, plsCur.r.n, plsCur.r.o ) )
			{
				if( drawLine )
					drawLine(  n, o, 0.9, 1.1, 'rgb(255,0,0)')
				//console.log( "Intersects somewhere.. %d<%d<%d %d<%d<%d", 0.0
				//         , r.t1, 1.0, plsCur.from, r.t2, plsCur.to );
				if( (-1 <= r.t1) && (r.t1 <= 1) &&
					((Math.min(plsCur.from,plsCur.to) <= r.t2) && (r.t2 <= Math.max(plsCur.from,plsCur.to))) )
				{
				return pCur;
				}
			}
			pCur = pCur.next( priorend );
		}while( pCur != pStart );
		return null;
	}
	
	move(x,y, lock) {
		const pStart = this.wall;
		let pCur = pStart;
		let priorend = [true];
		do {
			const o = pCur.line.r.o;
			//console.log( "Moving sector's line:", x, y );
			o.x += x
			o.y += y;
			pCur = pCur.next( priorend );
		}while( pCur != pStart );
		const walls = [];
		do {
			pCur.updateMating( walls, lock, false )
			pCur = pCur.next( priorend );
		}while( pCur != pStart );
		//console.log( "Resulting move moved", walls.length, "walls" );
		for( let wall of walls ) {
			//console.log( "update wall...", wall );
			wall.line.on( 'update' );
			//wall.set.on( 'update', wall );
		}
		this.on( 'update' );
		return walls;
	}

	
	// `this` is a SectorMsg, with a new Sector in it.
	static fromJSOX( field,val ) {
		try {

		// Collect onto the message first. Fields arrive in the encoder's order, so
		// `id` is not necessarily first; the sector it belongs to can only be picked
		// once everything is in hand.
		if( field ) {
			this[field] = val; // assign here; a returned falsy value would be dropped
			return undefined;
		}

		const sector = ( this.id === undefined )
		             ? localParseState.world.getSector()          // no id sent; allocate
		             : localParseState.world.sectorSet.getById( this.id );
		if( this.name    !== undefined ) sector.name    = this.name;
		if( this.r       !== undefined ) sector.r.set(this.r);
		if( this.texture !== undefined ) sector.texture = this.texture;
		if( this.wall    !== undefined ) sector.wall    = this.wall;
		if( this.floorHeight !== undefined ) sector.floorHeight = this.floorHeight;
		if( this.ceilingHeight !== undefined ) sector.ceilingHeight = this.ceilingHeight;
		sector.dirty = true;
		return sector;
		}catch(err) {
			console.log( "Failure in sector reviver:", err );
		}
	}

	static toJSOX(stringifier) {
		const keys = Object.keys( this );
		keys.push( "id" );
		const mirror = {};
		for( let key of keys ) mirror[key] = this[key];
		console.log( "Stringify wall mirror:", mirror );
	console.log( "Sector result will wrap this with a ~S?" );
		return stringifier.stringify( mirror );
	}


}

//--------------------------------------------

const undoOperations = {
		create : {
			sector : 0,
			wall : 0,
			label : 0,
		},
		delete : {
			sector : 0,
			wall : 0,
			label : 0,
		},
		set : {
			sector : 0,
			wall : 0,
			label : 0,
		}
		
	};
function setEnum() {
	let n = 1;
	const k1 = Object.keys( undoOperations );
	for( let k of k1 ) {
		const here = undoOperations[k];
		const k2 = Object.keys( here );
		for( let k of k2 ) {
			here[k] = n++;
		}
	}
}
setEnum();

class UndoRecord
{
	type = 0; // from enum
	data = null;  // depends on type
	next = null;
}


class World {
	#lines = new LineSet( this );
	get lineSet() { return this.#lines }
	get lines() { return this.#lines.array }
	#walls = new WallSet( this );
	get wallSet() { return this.#walls }
	get walls() { return this.#walls.array }
	#sectors = new SectorSet( this );
	get sectorSet() { return this.#sectors }
	get sectors() { return this.#sectors.array }
	#names = new NameSet( this );
	get nameSet() { return this.#names }
	get names() { return this.#names.array }
	#textures= new TextureSet(this);
	get textureSet() { return this.#textures }
	get textures() { return this.#textures.array }

	bodies = [];
	#firstUndo = null;
	#firstRedo = null;
	name = null;

	#events = {};
	

	constructor( msg ) {
        	if( msg instanceof WorldMsg ) {
                	//this.#lines = msg.lines;
                	//this.#walls = msg.walls;
                	//this.#sectors = msg.sectors;
                	//this.#names = msg.names
                        this.name = msg.name;
                	return;
                }
	}


	restoreSectorOwners() {
		for( const sector of this.sectors ) {
			if( !sector?.wall ) continue;
			let wall = sector.wall;
			const end = [true];
			do { wall.sector = sector; wall = wall.next(end); } while( wall !== sector.wall );
		}
		return this;
	}

	deleteSector(id) {
		const sector = this.sectors[id];
		if( !sector ) throw new Error('The sector no longer exists.');
		const removed = [];
		const end = [true];
		let wall = sector.wall;
		do { removed.push(wall); wall = wall.next(end); } while(wall !== sector.wall);
		const lines = new Set(removed.map(w=>w.line));
		for( const wall of removed ) {
			if( wall.into ) { wall.into.into = null; wall.into = null; }
			if( wall.peelMate ) { wall.peelMate.peelMate = null; wall.peelMate = null; }
			this.wallSet.drop(wall);
		}
		this.sectorSet.drop(sector);
		for( const line of lines )
			if( !this.walls.some(w=>w?.line === line) ) this.lineSet.drop(line);
		this.on('topology'); this.on('update');
	}

	findWallsAlong(start, end) {
		const direction = new Vector().sub(end,start);
		const hits = [];
		const seen = new Set();
		for( const wall of this.walls ) {
			if( !wall || seen.has(wall.line) ) continue;
			const line = wall.line;
			const hit = FindIntersectionTime(direction,start,line.r.n,line.r.o);
			if( hit && hit.t1 >= 0 && hit.t1 <= 1 &&
				hit.t2 >= Math.min(line.from,line.to) && hit.t2 <= Math.max(line.from,line.to) ) {
				hits.push({wall, t:hit.t1}); seen.add(line);
			}
		}
		return hits.sort((a,b)=>a.t-b.t).map(hit=>hit.wall);
	}

	createSector( wall, x, y ) {
		const w = this.getWall( { mating:wall } );

		const sector = this.getSector( { firstWall:wall });
		
	}
	getLine( opts ){
		return this.#lines.get( opts );
	}
	getWall( opts ){
		return this.#walls.get( opts );
	}
	getTexture( opts ){
		return this.#textures.get( opts );
	}
	getSector( opts ){
		return this.#sectors.get( opts );
	}
	createSquareSector( x, y ) {
				
		const wall1 = this.getWall( { world:this, start:null, startAtEnd:false, end:null, endAtEnd:false
						, using:new Ray( new Vector( x-5,0 ), new Vector( 0, 1 ) )  
								} );

		const sector = this.getSector( { firstWall : wall1,
								 normal: new Vector(0,0,1 ) } );
		
		const wall2 =	this.getWall( { world:this, start:wall1, startAtEnd:true, end:null, endAtEnd:false
						, using:new Ray( new Vector( 0,y+5,0 ), new Vector( 1, 0 ) )
								} );
	
		const wall3 = this.getWall( { world:this, start:wall1, startAtEnd:false, end:null, endAtEnd:true
						, using:new Ray( new Vector( 0,y-5,0 ), new Vector( 1, 0 ) )
								} )

		this.getWall( { world:this, start:wall3, startAtEnd:true, end:wall2, endAtEnd:true
				, using:new Ray( new Vector( x+5,0 ), new Vector( 0, 1 ) )  
					} );
			

		sector.checkWalls();
		
		const texture = this.getTexture( this.getName( "Default" ) );
		if( !texture.flags.bColor )
			texture.SetSolidColor( AColor( 170, 170, 170, 0x80 ) );
		sector.texture = texture;
		//MarkSectorUpdated( iWorld, iSector );
							
	}

	getName(name ) {
		return this.#names.get({name:name})
	}

	getSectorAround( o ) {
		for( let sector of this.sectors ) {
			if( sector?.contains( o ) ) return sector;
		}
	}


	moveSector( id, x, y, lock ){
		const sector = this.sectors[id];
		//console.log( "move sector:", sector, id, x, y );
		const walls = sector.move( x, y, lock );
		//console.log( "TRIGGER UPDATE", walls, this.#events );
		if( walls.length )
			this.on( "update" );
	}

	setSectorHeights(id,floorHeight,ceilingHeight) {
		const sector=this.sectors[id];
		if(!sector) throw new Error('The sector no longer exists.');
		if(!Number.isFinite(floorHeight) || !Number.isFinite(ceilingHeight) || floorHeight>=ceilingHeight)
			throw new Error('Floor and ceiling must be finite, with the ceiling above the floor.');
		sector.floorHeight=floorHeight;sector.ceilingHeight=ceilingHeight;
		sector.dirty=true;
		this.on('update');
	}

	on( event, data, data2 ) {
		if( "function" === typeof data ) {
			_debug_events && console.log( "REGSITERING EVENT IN");
			const newEvent = {cb:data,param:data2};
			if( event in this.#events )
				this.#events[event].push( newEvent );
			else
				this.#events[event] = [newEvent];
		}
		else{
			_debug_events && console.log( "USING EVENT IN", event );
			try {
			if( event in this.#events ) {
				this.#events[event].forEach( cb=>cb.cb.call(cb.param,data,data2) );
			}
			}catch(err) {
				console.log( "Callback event threw an error", err );
			}
		}
	}
	toJSOX(stringifier) {
		const msg = {
			names : this.#names.toObject(),
			sectors : this.#sectors.toObject(),
			walls : this.#walls.toObject(),
			lines : this.#lines.toObject()
		}
		//console.log( "PARAM:", stringifier );
		//console.log( "Stringifying mirror world" );
		return stringifier.stringify( msg );
	}
	
/*
	POBJECT object;

	PDATAQUEUE UpdatedLines;
	CRITICALSECTION csDeletions;
	struct all_flagset deletions;
*/


	static fromJSOX( field, val ) {
		//console.log( "FIELD:", field );
		if( !field ) {
			return this.world;
		}
		return val;//this.world[field]  /// element allocation comes directly from the correct arrays anyway.
	}

	/** @nocollapse */
	/*
	static fromJSOX( field,val ) {
		if( !field ) {
			if( this instanceof WorldMsg ){
				console.log( "Create new world from world message");
                           return new World( this );
			}
		}else {        	
			this[field] = val;
			return undefined;
		}
	}
	*/
	/** @nocollapse */
	static toJSOX(stringifier) {
		return this.toJSOX(stringifier);
	}

}


class WorldMsg {
	world = new World();
	names = null;
	sectors = null;
	walls = null;
	lines = null;	
	constructor() {
		localParseState.world = this.world;
	}
}


/*
World.revive = function(field,val) {
	if( field ) {
		return val;
	}else {
		return this;
	}
}
*/	



const classes = {
	World,
	Sector,
	Wall,
	Line,
	Name,
	Texture,
	UndoRecord,

	setDecoders(jsox) {
		jsox.fromJSOX( "~Wr", WorldMsg, World.fromJSOX );
		jsox.fromJSOX( "~S", SectorMsg, Sector.fromJSOX );
		jsox.fromJSOX( "~Wl", WallMsg, Wall.fromJSOX );
		jsox.fromJSOX( "~L", LineMsg, Line.fromJSOX );
		jsox.fromJSOX( "~N", NameMsg, Name.fromJSOX );
		jsox.fromJSOX( "~T", TextureMsg, Texture.fromJSOX );
		jsox.fromJSOX( "v3", Vector );
		jsox.fromJSOX( "r", Ray );
	},
	setEncoders(jsox) {
		jsox.toJSOX( "~Wr", World, World.toJSOX );
		jsox.toJSOX( "~S", Sector, Sector.toJSOX );
		jsox.toJSOX( "~Wl", Wall, Wall.toJSOX );
		jsox.toJSOX( "~L", Line, Line.toJSOX );
		jsox.toJSOX( "~N", Name );
		jsox.toJSOX( "~T", Texture );
		jsox.toJSOX( "v3", Vector );
		jsox.toJSOX( "r", Ray );
	},
	setDrawLine(d) {
		drawLine = d;
	}
}


export {classes, World,Sector,Wall,Line,Name,Texture,UndoRecord,Vector}
export default classes;

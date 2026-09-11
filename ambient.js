/* Original domain-warped aurora shader: fluid-looking light, not a fluid-physics solver. */
(function(){
  'use strict';
  const canvases=[...document.querySelectorAll('canvas[data-ambient]')];if(!canvases.length)return;
  const media=matchMedia('(prefers-reduced-motion: reduce)'),coarse=matchMedia('(pointer: coarse)');
  function stored(key,fallback){try{const v=localStorage.getItem(key);return v===null?fallback:v==='true';}catch{return fallback;}}
  let ambient=stored('gp-ambient',true),reduced=stored('gp-reduce-motion',false);
  const scenes=[];
  const vertex='attribute vec2 position;void main(){gl_Position=vec4(position,0.0,1.0);}';
  const fragment=`
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    uniform vec2 resolution;uniform float time;uniform vec2 pointer;uniform float touch;
    float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.)),f.x),f.y);}
    float fbm(vec2 p){float n=0.,a=.5;for(int i=0;i<4;i++){n+=a*noise(p);p=mat2(.8,-.6,.6,.8)*p*2.03+1.7;a*=.5;}return n;}
    void main(){
      vec2 uv=gl_FragCoord.xy/resolution;float aspect=resolution.x/resolution.y;vec2 p=vec2(uv.x*aspect,uv.y)*2.0;
      vec2 d=uv-pointer;float influence=exp(-dot(d,d)*9.)*touch;p+=vec2(-d.y,d.x)*influence*.65;
      float t=time*.085;
      vec2 warp=vec2(fbm(p+vec2(t,-t*.4)),fbm(p+vec2(4.2,-t*.7)));
      float flow=fbm(p+warp*2.5+vec2(-t*.5,t*.4));
      float wave=uv.y+.16*sin(uv.x*5.0+t)+.30*(flow-.5);
      float ribbon=exp(-abs(wave-.43)*18.)+.45*exp(-abs(wave-.66)*23.);
      float folds=.4+.6*fbm(p*1.6+warp*3.-t);
      float edge=smoothstep(0.,.16,uv.y)*smoothstep(0.,.16,1.-uv.y);
      float light=ribbon*folds*edge;
      vec3 purple=vec3(.48,.29,.80),lavender=vec3(.70,.57,.94);
      vec3 color=mix(purple,lavender,smoothstep(.25,.78,flow))*light;
      gl_FragColor=vec4(color,1.0);
    }`;
  function create(canvas){
    const host=canvas.parentElement;let gl,program,buffer,uniforms,lost=false,visible=false,raf=0,last=0,elapsed=0,mx=.5,my=.5,tx=.5,ty=.5,strength=0,targetStrength=0;
    function init(){
      gl=canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'low-power'});if(!gl)return false;
      const shaders=[];
      function compile(type,source){const shader=gl.createShader(type);shaders.push(shader);gl.shaderSource(shader,source);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error('Shader unavailable');return shader;}
      try{program=gl.createProgram();gl.attachShader(program,compile(gl.VERTEX_SHADER,vertex));gl.attachShader(program,compile(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('Shader unavailable');
        gl.useProgram(program);buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);const loc=gl.getAttribLocation(program,'position');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
        uniforms=Object.fromEntries(['resolution','time','pointer','touch'].map(n=>[n,gl.getUniformLocation(program,n)]));shaders.forEach(s=>gl.deleteShader(s));host.classList.add('ambient-ready');return true;
      }catch{shaders.forEach(s=>gl.deleteShader(s));if(program)gl.deleteProgram(program);program=null;host.classList.remove('ambient-ready');return false;}
    }
    function size(){const r=host.getBoundingClientRect();const max=coarse.matches?440:850,scale=Math.min(1,max/Math.max(1,r.width));canvas.width=Math.max(2,Math.round(r.width*scale));canvas.height=Math.max(2,Math.round(r.height*scale));gl?.viewport(0,0,canvas.width,canvas.height);}
    function allowed(){return ambient&&!reduced&&!media.matches&&!document.hidden&&visible&&!lost&&program;}
    function stop(){if(raf)cancelAnimationFrame(raf);raf=0;last=0;}
    function tick(now){raf=0;if(!allowed())return;const interval=coarse.matches?50:33;
      if(!last||now-last>=interval){const dt=last?Math.min((now-last)/1000,.1):0;last=now;elapsed+=dt;mx+=(tx-mx)*.055;my+=(ty-my)*.055;strength+=(targetStrength-strength)*.05;
        gl.useProgram(program);gl.uniform2f(uniforms.resolution,canvas.width,canvas.height);gl.uniform1f(uniforms.time,elapsed);gl.uniform2f(uniforms.pointer,mx,my);gl.uniform1f(uniforms.touch,strength);gl.drawArrays(gl.TRIANGLES,0,6);
      }raf=requestAnimationFrame(tick);
    }
    function sync(){host.classList.toggle('ambient-off',!ambient||reduced||media.matches);if(allowed()){if(!raf)raf=requestAnimationFrame(tick);}else stop();}
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;stop();host.classList.remove('ambient-ready');});
    canvas.addEventListener('webglcontextrestored',()=>{lost=false;program=null;if(init()){size();sync();}});
    const interaction=host.closest('.auth-screen,.schedule-panel')||host;
    interaction.addEventListener('pointermove',e=>{if(!allowed()||coarse.matches)return;const r=host.getBoundingClientRect();tx=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));ty=1-Math.max(0,Math.min(1,(e.clientY-r.top)/r.height));targetStrength=1;},{passive:true});
    interaction.addEventListener('pointerleave',()=>{targetStrength=0;},{passive:true});
    if(init()){size();if(typeof ResizeObserver==='function')new ResizeObserver(size).observe(host);else window.addEventListener('resize',size,{passive:true});}
    if(typeof IntersectionObserver==='function')new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;sync();}).observe(host);else visible=true;
    return{sync,stop};
  }
  canvases.forEach(canvas=>{try{scenes.push(create(canvas));}catch{canvas.parentElement.classList.remove('ambient-ready');}});
  function sync(){const control=document.getElementById('reduce-motion');reduced=control?control.checked:stored('gp-reduce-motion',reduced);document.documentElement.classList.toggle('reduce-motion',reduced);scenes.forEach(s=>s.sync());
    document.querySelectorAll('[data-ambient-toggle]').forEach(button=>{button.setAttribute('aria-pressed',String(ambient));button.textContent=ambient?'Ambient effects: On':'Ambient effects: Off';});const field=document.getElementById('ambient-effects');if(field)field.checked=ambient;
  }
  function set(value){ambient=value;try{localStorage.setItem('gp-ambient',String(value));}catch{}sync();}
  document.querySelectorAll('[data-ambient-toggle]').forEach(b=>b.addEventListener('click',()=>set(!ambient)));
  document.getElementById('ambient-effects')?.addEventListener('change',e=>set(e.target.checked));
  document.addEventListener('visibilitychange',sync);media.addEventListener?.('change',sync);window.addEventListener('planner-motion-change',sync);
  window.addEventListener('storage',e=>{if(e.key==='gp-ambient')ambient=stored('gp-ambient',true);if(['gp-ambient','gp-reduce-motion'].includes(e.key))sync();});
  window.addEventListener('pagehide',()=>scenes.forEach(s=>s.stop()));window.addEventListener('pageshow',sync);
  sync();
})();

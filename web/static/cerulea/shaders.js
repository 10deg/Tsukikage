// Cerulea (MIT), LoveDaisy/Cerulea gh-pages. Moon adds camera rays,
// linear celestial radiance and tiled output around the original atlas shader.
export const vs=`#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
export const fs=`#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D atlas0,atlas1,atlas2,atlas3,atlas4,atlas5,atlas6,atlas7,axes;
uniform ivec4 counts;
uniform vec2 resolution,heights;
uniform vec4 aodNodes;
uniform float exposure,solarScale,heightWeight,aodValue,targetHeight;
uniform vec4 viewport,azElBounds;
uniform vec3 camera,yawPitchSun;
uniform int perspective;
uniform sampler2D moonImage,beam,twilight;
uniform sampler2D lunarAtlas0,lunarAtlas1,lunarAtlas2,lunarAtlas3;
uniform vec4 lunarGrid;
uniform vec2 lunarBearing;
uniform float groundRay;
uniform float twilightWeight,moonlightScale,lunarHeight;
uniform bool visual;
uniform vec3 moonDirection,moonRight,moonUp,sunDirection;
uniform vec2 moonExtent,moonRotation;
uniform bvec2 moonFlip;
uniform float moonScale,moonLimb,sunScale,sunRadius,lineScale;
uniform bool showMoon,showSun,observation,showHorizon,showLimb;
uniform int heightMode,aodInterval;
out vec4 frag;
const float PI=3.141592653589793;
float axis(int row,int i){return texelFetch(axes,ivec2(i,row),0).r;}
vec2 bracket(int row,int n,float x){int lo=0,hi=n-1;for(int k=0;k<8;k++){int m=(lo+hi)/2;if(axis(row,m)<=x)lo=m;else hi=m;}lo=min(lo,n-2);float a=axis(row,lo),b=axis(row,lo+1);return vec2(float(lo),clamp((x-a)/(b-a),0.,1.));}
vec4 bilinear(sampler2D tex,vec2 a,vec2 b,int offset){ivec2 ij=ivec2(int(b.x),int(a.x)+offset);return mix(mix(texelFetch(tex,ij,0),texelFetch(tex,ij+ivec2(1,0),0),b.y),mix(texelFetch(tex,ij+ivec2(0,1),0),texelFetch(tex,ij+ivec2(1,1),0),b.y),a.y);}
// Azimuth is arbitrary at a chart pole; GLSL atan(0,0) is undefined.
vec3 worldSky(sampler2D tex,vec3 d){float az=(d.x==0.&&d.y==0.)?0.:abs(degrees(atan(d.y,d.x)));return bilinear(tex,bracket(0,counts.x,d.z),bracket(1,counts.y,az),0).rgb;}
vec3 sampleSky(sampler2D tex,vec3 d,float h){vec3 w=worldSky(tex,d);
float r=radians(h);vec3 s=vec3(cos(r),0,sin(r)),e=vec3(-sin(r),0,cos(r));float psi=degrees(atan(length(vec2(dot(d,e),d.y)),dot(d,s)));if(psi>12.)return w;
float pe=dot(d,e);float chi=(d.y==0.&&pe==0.)?0.:mod(degrees(atan(d.y,pe))+360.,360.);vec2 a=bracket(2,counts.z,psi),b=bracket(3,counts.w,chi);ivec2 ij=ivec2(int(b.x),int(a.x)+counts.x);
// Interpolated corner confidence gives identical edge values in adjacent cells.
float coverage=0.;vec3 weighted=vec3(0.);for(int i=0;i<2;i++)for(int j=0;j<2;j++){vec4 v=texelFetch(tex,ij+ivec2(j,i),0);float weight=(i==0?1.-a.y:a.y)*(j==0?1.-b.y:b.y)*smoothstep(0.,sin(radians(.05)),v.a);coverage+=weight;weighted+=weight*v.rgb;}
float blend=smoothstep(0.,1.,(12.-psi)/4.)*smoothstep(0.,1.,coverage);return mix(w,weighted/max(coverage,1e-30),blend);}
vec3 heightMix(sampler2D a,sampler2D b,vec3 d){vec3 x=sampleSky(a,d,heights.x>=12.?targetHeight:heights.x),y=sampleSky(b,d,heights.x>=12.?targetHeight:heights.y);return heightMode==1?exp(mix(log(max(x,vec3(1e-30))),log(max(y,vec3(1e-30))),heightWeight)):mix(x,y,heightWeight);}
float harmonic(float d0,float d1,float h0,float h1){if(d0*d1<=0.)return 0.;float w1=2.*h1+h0,w2=h1+2.*h0;return (w1+w2)/(w1/d0+w2/d1);}
vec3 harmonic3(vec3 a,vec3 b,float h0,float h1){return vec3(harmonic(a.x,b.x,h0,h1),harmonic(a.y,b.y,h0,h1),harmonic(a.z,b.z,h0,h1));}
float endpoint(float d0,float d1,float h0,float h1){float m=((2.*h0+h1)*d0-h0*d1)/(h0+h1);if(m*d0<=0.)return 0.;if(d0*d1<0.&&abs(m)>abs(3.*d0))return 3.*d0;return m;}
vec3 endpoint3(vec3 a,vec3 b,float h0,float h1){return vec3(endpoint(a.x,b.x,h0,h1),endpoint(a.y,b.y,h0,h1),endpoint(a.z,b.z,h0,h1));}
vec3 aodMix(vec3 v0,vec3 v1,vec3 v2,vec3 v3){v0=log(max(v0,vec3(1e-30)));v1=log(max(v1,vec3(1e-30)));v2=log(max(v2,vec3(1e-30)));v3=log(max(v3,vec3(1e-30)));
float h0=aodNodes.y-aodNodes.x,h1=aodNodes.z-aodNodes.y,h2=aodNodes.w-aodNodes.z;vec3 d0=(v1-v0)/h0,d1=(v2-v1)/h1,d2=(v3-v2)/h2;
vec3 a,b,ma,mb;float h,x;if(aodInterval==0){a=v0;b=v1;ma=endpoint3(d0,d1,h0,h1);mb=harmonic3(d0,d1,h0,h1);h=h0;x=aodNodes.x;}else if(aodInterval==1){a=v1;b=v2;ma=harmonic3(d0,d1,h0,h1);mb=harmonic3(d1,d2,h1,h2);h=h1;x=aodNodes.y;}else{a=v2;b=v3;ma=harmonic3(d1,d2,h1,h2);mb=endpoint3(d2,d1,h2,h1);h=h2;x=aodNodes.z;}
float t=clamp((aodValue-x)/h,0.,1.);float t2=t*t,t3=t2*t;return exp((2.*t3-3.*t2+1.)*a+(t3-2.*t2+t)*h*ma+(-2.*t3+3.*t2)*b+(t3-t2)*h*mb);}
float aces(float x){x=max(x,0.)*.6;return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
vec3 direction(float azimuth, float elevation) {
  float a = radians(azimuth), e = radians(elevation);
  return vec3(cos(e)*cos(a), cos(e)*sin(a), sin(e));
}

vec3 viewDirection(vec2 pixel) {
  if (perspective == 1) {
    float a = radians(yawPitchSun.x-yawPitchSun.z), e = radians(yawPitchSun.y);
    vec3 centre = vec3(cos(e)*cos(a), cos(e)*sin(a), sin(e));
    vec3 right = vec3(-sin(a), cos(a), 0.);
    vec3 up = vec3(-sin(e)*cos(a), -sin(e)*sin(a), cos(e));
    vec2 p = (pixel-camera.xy)*vec2(camera.z, -camera.z);
    return normalize(centre+right*p.x+up*p.y);
  }
  vec2 fraction = pixel/viewport.zw;
  float azimuth = mix(azElBounds.x, azElBounds.y, fraction.x);
  float elevation = mix(azElBounds.w, azElBounds.z, fraction.y);
  if (elevation < -90. || elevation > 90.) return vec3(0.,0.,-1.);
  return direction(azimuth-yawPitchSun.z, elevation);
}

vec4 sampleTransmission(sampler2D throughput, float elevation) {
  int last = textureSize(throughput,0).x-1;
  float point = sqrt(clamp(elevation/90.,0.,1.))*float(last);
  int left = int(floor(point));
  vec4 lower = texelFetch(throughput,ivec2(left,0),0);
  vec4 upper = texelFetch(throughput,ivec2(min(left+1,last),0),0);
  return mix(lower, upper, fract(point));
}

vec3 rgbToXyz(vec3 rgb) {
  return mat3(.4124,.2126,.0193, .3576,.7152,.1192, .1805,.0722,.9505)*rgb;
}

// Compress saturated colours towards the same luminance. Near the horizon
// blue extinction can put the red channel outside SDR even with the lunar
// exposure bounded. Clipping that channel would erase detail from the rim.
vec3 observationGamut(vec3 color, float luminance) {
  vec3 chroma = color - luminance;
  float positive = max(max(chroma.r,chroma.g),chroma.b);
  float negative = -min(min(chroma.r,chroma.g),chroma.b);
  float scale = 1.;
  float headroom = max(.995-luminance,0.);
  float knee = headroom*.9;
  if (positive>knee) {
    float width = headroom-knee;
    float excess = positive-knee;
    scale = (knee+width*excess/(width+excess))/positive;
  }
  if (negative*scale>luminance) scale = luminance/negative;
  return vec3(luminance) + chroma*scale;
}

vec4 moonSample(vec3 d) {
  float forward = dot(d, moonDirection);
  vec2 p = vec2(dot(d,moonRight), dot(d,moonUp))/max(forward,1.e-6);
  // The raster has its origin at the upper left. Undo the observed roll
  // in the plane of the sky before reading it.
  p = mat2(moonRotation.x, moonRotation.y, -moonRotation.y, moonRotation.x)*p;
  p *= moonExtent;
  if (moonFlip.x) p.x = -p.x;
  if (moonFlip.y) p.y = -p.y;
  vec2 uv = .5 + p*vec2(1.,-1.);
  // Derivatives must be taken before divergent control flow. Otherwise
  // isolated fragments at the rotated raster boundary sample a coarse mip.
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  if (forward <= 0. || any(greaterThan(abs(uv-.5),vec2(.5)))) return vec4(0.);
  return textureGrad(moonImage,uv,dx,dy);
}

// Invert refraction on each apparent ray before testing the geometric disks.
// Rotate by the small tabulated correction, avoiding cancellation at high zoom.
vec3 geometricDirection(vec3 d, float elevation, float correction) {
  if (elevation<0.) {
    float taper = 1.-elevation*elevation/8100.;
    correction = (2.*groundRay-correction)*taper*taper/(1.+elevation*elevation/64.);
  }
  vec2 horizontal = length(d.xy)>1.e-8 ? normalize(d.xy) : vec2(1.,0.);
  vec3 verticalTangent = vec3(-d.z*horizontal,length(d.xy));
  float angle = radians(correction);
  return cos(angle)*d + sin(angle)*verticalTangent;
}

vec3 sunDisk(vec3 trueDirection, vec3 transmitted) {
  float offAxis = length(cross(trueDirection,sunDirection));
  float edge = max(fwidth(offAxis)*.65,1e-7);
  float coverage = 1.-smoothstep(sunRadius-edge,sunRadius+edge,offAxis);
  return dot(trueDirection,sunDirection)>0. ? rgbToXyz(transmitted)*sunScale*coverage : vec3(0.);
}

float hiddenMoonLimb(vec3 d, vec2 radial, float distanceToCentre, float pixelAngle) {
  float across = abs(distanceToCentre-moonLimb)/pixelAngle;
  float stroke = 1.-smoothstep(.15*lineScale,.85*lineScale,across);
  vec2 tangent = normalize(vec2(-radial.y,radial.x)+vec2(1.e-12));
  vec2 dx = vec2(dot(dFdx(d),moonRight),dot(dFdx(d),moonUp));
  vec2 dy = vec2(dot(dFdy(d),moonRight),dot(dFdy(d),moonUp));
  float radiansPerPixel = max(length(vec2(dot(dx,tangent),dot(dy,tangent))),1.e-8);
  vec2 angularStep = radians(abs(azElBounds.yw-azElBounds.xz))/viewport.zw;
  float angularPixel = perspective == 1 ? camera.z : max(angularStep.x,angularStep.y);
  float dashes = max(4.,floor(2.*PI*moonLimb/(8.*lineScale*angularPixel)+.5));
  float phase = distanceToCentre > 0. ? atan(radial.y,radial.x)*dashes/(2.*PI) : 0.;
  float edge = clamp(radiansPerPixel*dashes/(2.*PI*moonLimb),.015,.25);
  float ink = 1.-smoothstep(.30-edge,.30+edge,abs(fract(phase+.5)-.5));
  return stroke*ink*step(0.,dot(d,moonDirection));
}

vec3 lunarPair(sampler2D a, sampler2D b, vec3 d) {
  vec2 angles = lunarGrid.x >= 12. ? vec2(lunarHeight) : lunarGrid.xy;
  vec3 lo = sampleSky(a,d,angles.x), hi = sampleSky(b,d,angles.y);
  if (lunarGrid.y > 2.) return mix(lo,hi,lunarGrid.z);
  return exp(mix(log(max(lo,vec3(1.e-30))),log(max(hi,vec3(1.e-30))),lunarGrid.z));
}

vec3 foregroundSky(vec3 d, vec3 transmitted) {
  vec3 xyz = vec3(0.);
  if (twilightWeight < 1.) {
    vec3 v0=heightMix(atlas0,atlas1,d),v1=heightMix(atlas2,atlas3,d);
    vec3 v2=heightMix(atlas4,atlas5,d),v3=heightMix(atlas6,atlas7,d);
    xyz = aodMix(v0,v1,v2,v3);
  }
  if (twilightWeight > 0.) {
    xyz = mix(xyz,worldSky(twilight,d),twilightWeight);
  }
  xyz *= solarScale;
  if (moonlightScale > 0.) {
    vec3 m = vec3(dot(d.xy,lunarBearing),dot(d.xy,vec2(-lunarBearing.y,lunarBearing.x)),d.z);
    vec3 low = lunarPair(lunarAtlas0,lunarAtlas1,m);
    vec3 high = lunarPair(lunarAtlas2,lunarAtlas3,m);
    xyz += moonlightScale*exp(mix(log(max(low,vec3(1.e-30))),log(max(high,vec3(1.e-30))),lunarGrid.w));
  }
  // Quiet dark-sky background. Van Rhijn path length through a 90 km
  // emission layer, with extinction below it. Nominal 0.2 mcd/m² at zenith.
  if (observation || twilightWeight > 0.) {
    const float ratio = 6371./6461.;
    float path = inversesqrt(1.-ratio*ratio*(1.-d.z*d.z));
    xyz += rgbToXyz(transmitted)*(path*.0002/(683.*165.));
  }
  return xyz;
}

void main() {
  vec2 pixel = viewport.xy+vec2(gl_FragCoord.x,resolution.y-gl_FragCoord.y);
  vec3 d = viewDirection(pixel);
  float horizonDistance = abs(d.z)/max(length(vec2(dFdx(d.z),dFdy(d.z))),1.e-8);
  float horizon = showHorizon ? 1.-smoothstep(.20*lineScale,.80*lineScale,horizonDistance) : 0.;
  vec3 lineColor = vec3(.63,.68,.74);
  float apparent = degrees(atan(d.z,length(d.xy)));
  vec4 ray = sampleTransmission(beam,abs(apparent));
  vec3 geometric = geometricDirection(d,apparent,ray.a);
  float hiddenLimb = 0.;
  if (showLimb && showMoon) {
    vec2 radial = vec2(dot(geometric,moonRight),dot(geometric,moonUp));
    float distanceToCentre = length(radial);
    float pixelAngle = max(length(vec2(dFdx(distanceToCentre),dFdy(distanceToCentre))),1.e-8);
    hiddenLimb = hiddenMoonLimb(geometric,radial,distanceToCentre,pixelAngle);
  }
  vec3 direct = showSun ? sunDisk(geometric,ray.rgb) : vec3(0.);
  vec4 moon = showMoon ? moonSample(geometric) : vec4(0.);
  if (d.z < 0.) {
    frag = vec4(observation ? lineColor*max(horizon,hiddenLimb) : vec3(.055),1.);
    return;
  }
  vec3 xyz = foregroundSky(d,ray.rgb);
  // Premultiplied lunar radiance and foreground diffuse light share one
  // exposure. Only direct sunlight is occulted by the lunar silhouette.
  xyz += rgbToXyz(moon.rgb*ray.rgb*moonScale);
  xyz += direct*(1.-moon.a);

  vec3 rgb=vec3(dot(vec3(3.2406,-1.5372,-.4986),xyz),
                dot(vec3(-.9689,1.8758,.0415),xyz),
                dot(vec3(.0557,-.2040,1.0570),xyz));
  rgb*=exposure;
  float lum=dot(rgb,vec3(.2126,.7152,.0722));
  // A compressive response with a non-clipping shoulder spans the
  // photopic and twilight regimes. The reference viewer keeps its ACES.
  float signal = pow(max(2.*lum,0.),.45);
  float displayLum=visual ? signal/(1.+signal) : aces(lum);
  rgb*=lum>1e-12?displayLum/max(lum,1e-12):0.;
  if (observation) rgb=observationGamut(rgb,displayLum);
  rgb=clamp(rgb,0.,1.);
  rgb=mix(12.92*rgb,1.055*pow(rgb,vec3(1./2.4))-.055,step(vec3(.0031308),rgb));
  frag=vec4(mix(rgb,lineColor,horizon),1.);
}
`;

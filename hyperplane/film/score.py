"""A 96-second original stereo score for the Hyperplane recording.

Run with Python 3, numpy 2.5.5 and scipy 1.18.1. Pass a WAV output path.
All instruments and effects are synthesized here. The bell intervals for the
launch, harvest and landing are shared with The Gravity Orchard.
"""
import math
import sys
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

SR = 48000
LENGTH = 96
rng = np.random.default_rng(20261215)
mix = np.zeros((SR * LENGTH, 2), dtype=np.float64)
room = np.zeros_like(mix)
TAU = np.pi * 2


def time(seconds):
    return np.arange(round(seconds * SR)) / SR


def note(midi):
    return 440 * 2 ** ((midi - 69) / 12)


def sample(at, sound, level, pan=0, wet=.12):
    i = round(at * SR)
    if i < 0:
        sound = sound[-i:]
        i = 0
    n = min(len(sound), len(mix) - i)
    if n <= 0:
        return
    for ch, side in enumerate((-1, 1)):
        s = sound[:n] * level * math.sqrt(.5 + .5 * side * pan)
        mix[i:i+n, ch] += s
        if wet:
            room[i:i+n, ch] += s * wet


def pluck(at, midi, level=.16, pan=0, length=1.3, shimmer=False):
    t = time(length)
    hz = note(midi)
    p = TAU * hz * t
    attack = 1 - np.exp(-t * 750)
    env = np.exp(-5.3 * t / length) * attack
    wavelet = np.sin(p + .13 * np.exp(-14*t) * np.sin(2*p))
    wavelet += .34 * np.exp(-3.2*t) * np.sin(2.003*p)
    wavelet += .15 * np.exp(-11*t) * np.sin(3.008*p)
    if shimmer:
        wavelet += .18 * np.sin(p * 4.01) * np.exp(-7*t)
    sample(at, wavelet*env, level, pan, .32)


def pad(at, notes, level=.04):
    t = time(3.6)
    env = np.minimum(1, t / .44) * np.maximum(0, np.minimum(1, (3.6-t)/1.9))
    env *= .84 + .16*np.sin(t * TAU * 2 - 1.2)
    for i, key in enumerate(notes):
        p = TAU * note(key) * t
        for sign in (-1, 1):
            w = np.sin(p*(1+sign*.0022) + .09*np.sin(t*5))
            w += .23*np.sin(p*(2+sign*.0028)) + .07*np.sin(3*p)
            sample(at, env*w, level, sign*(.28+.12*i), .3)


def bass(at, key, length, level=.21):
    t = time(length)
    p = TAU * note(key) * (t+.0008*(1-np.exp(-75*t)))
    env = (1-np.exp(-90*t)) * np.minimum(1,(length-t)*14) * np.exp(-1.35*t/length)
    w = np.sin(p) + .22*np.sin(2*p) + .1*np.sin(3*p)*np.exp(-5*t)
    sample(at, w*env, level, 0, .04)


def noise(t, low, high):
    filt = butter(2, [low, high], btype='bandpass', fs=SR, output='sos')
    n = sosfilt(filt, rng.normal(size=len(t)))
    return n / np.std(n)


def beat(at, level):
    t = time(.34)
    p = TAU * (49*t + 1.59*(1-np.exp(-59*t)))
    w = np.sin(p) * np.exp(-14*t) + .16*noise(t,800,4000)*np.exp(-280*t)
    sample(at, w*(1-np.exp(-990*t)), level, 0, .018)


def rim(at, level):
    t = time(.21)
    n = noise(t,800,8700)*.62 + .65*np.sin(TAU*218*t)
    n *= np.exp(-30*t) * (1-np.exp(-700*t))
    sample(at, n, level,-.12,.14)


def brush(at, level, side):
    t = time(.15)
    w = noise(t,6200,12900) * (1-np.exp(-1300*t)) * np.exp(-47*t)
    sample(at,w,level,side,.05)


def sweep(at, span=.72, level=.061, pan=0, rising=True):
    t = time(span)
    r = t/span
    n = rng.normal(size=len(t))
    bands = [(90,350),(300,1120),(1050,3200),(2600,7900)]
    wind = np.zeros_like(t)
    for i,(lo,hi) in enumerate(bands):
        w = sosfilt(butter(2,[lo,hi],fs=SR,btype='bandpass',output='sos'), n)
        k = (r if rising else 1-r) * (len(bands)-1)
        wind += (w/np.std(w)) * np.exp(-1.6*(k-i)**2) * [1,.75,.53,.27][i]
    env = np.sin(np.pi * r)**2
    for side in (-1,1):
        sample(at,wind*env*(.6+side*(r-.5)*.8),level,.72*side+.25*pan,.115)


def game_chime(at, pitches, level=.135, span=.38):
    t = time(span)
    for i,hz in enumerate(pitches):
        env = np.minimum(1, t/.009)*np.exp(-13.5*t)
        p = TAU * hz*t
        sample(at+i*.059,env*(np.sin(p)+.14*np.sin(2*p)),level,(-1)**i*.26,.36)


# One bar is two seconds at 120 beats per minute. Shared notes let the
# arpeggios change colour gently while the viewer reads the captions.
chords = {
    'G':(31,[55,59,62,69]),
    'E':(28,[55,59,62,66]),
    'C':(36,[52,55,59,62]),
    'D':(38,[54,57,62,64]),
    'A':(33,[52,55,60,64]),
    'B':(35,[54,57,62,66]),
}
changes = 'G D E C G D E C G B C D G D E C A E C D E B C D A C D D G D E C G D C D G C A D E B C D E C G G'.split()
assert len(changes)==48
for bar, name in enumerate(changes):
    at = bar*2
    root, voicing = chords[name]
    quiet = bar in (0,1,3,7,12,16,24,26,27,36,37,43,44,45,46,47)
    flying = 28 <= bar <= 36
    pad(at-.08, voicing, .033 if quiet else .044)
    bass(at+.03, root, 1.80 if quiet else .84, .19 if quiet else .235)
    if not quiet:
        bass(at+.96, root+12, .31, .155)
        bass(at+1.39, root, .47, .18)
    pattern = ([0,2,1,3,2,1,3,2] if bar%2==0 else [0,1,3,2,1,3,2,1])
    for step, degree in enumerate(pattern):
        if quiet and step not in (0,3,6):
            continue
        if 38<=bar<=42 and step%2==1:
            continue
        pitch = voicing[degree]+(12 if step not in (0,5) else 0)
        pluck(at+step*.25, pitch, (.074 if step%2 else .098)*(.66 if quiet else 1),
              .6*math.sin(bar+step*.72), .76 if flying else 1.02)
    if not quiet:
        for k in ([0,.5,1,1.5] if flying else [0,1,1.75] if bar%4==3 else [0,1]):
            beat(at+k, .37 if flying else .28)
        for k in (.5,1.5):
            rim(at+k,.155 if flying else .091)
        for k in range(8):
            brush(at+k*.25, (.047 if k%2 else .018)*(.7 if not flying else 1),.3*(-1)**k)


# Original six-note answer. The last two bars resolve the opening phrase.
for start, offset, volume in [(0,0,.135),(8,-12,.074),(24,0,.132),(36,-12,.111),(56,0,.123),
                              (64,0,.151),(72,0,.095),(92,0,.145)]:
    for i,(when,key) in enumerate([(0,79),(.375,83),(.75,86),(1.625,81),(2.25,79),(2.875,74)]):
        pluck(start+when,key+offset,volume,.42*math.cos(i*1.16),1.44,True)

for launch in (3.46, 6.43, 11.45, 15.41, 23.45, 28.45, 35.41, 38.47, 42.44, 49.46, 52.43, 57.44,
               69.45,70.98,72.46,73.95,79,86.49,91.98):
    sweep(launch-.37,.57,.047,.43,True)
for at in [17.02,19.65,21.32,26.06,36.64,43.04,46.84,49.94,79.48,82.07,84.83]:
    rim(at,.102)
    pluck(at,91,.106,.08,.28)

# Rescore the recorded events with the same intervals the game uses.
game_chime(26.0,[330,494,660],.11)
game_chime(27.5,[247],.152)
game_chime(28.08,[660,988],.103)
sweep(27.88,.59,.075)
game_chime(28.22,[392,784],.15)
game_chime(28.67,[392,494,587,784,988,1175],.121)
for flyby in [4.1,5.9,59.0,61.32,64.16,70.4,71.64,73.0]:
    sweep(flyby-.32,.91,.082,.64)
    sweep(flyby+.1,.82,.055,-.34,False)
for hit in [4.47,61.73,64.73]:
    game_chime(hit,[784,988,1319,1568],.135)
for at in [60.64,63.25,65.12]:
    game_chime(at,[523,784],.112)
game_chime(58.62,[392,784],.16)
game_chime(65.17,[659,784,988,1319],.139)
game_chime(68.34,[392,494,587,784,988,1175],.147,.47)
game_chime(92.1,[392,494,587,784,988,1175],.11,.57)

# Cross-channel reflections. Keep transients clear and centre the bass.
for i,delay in enumerate([.118,.202,.337,.497,.718,.871,1.13]):
    k=int(delay*SR)
    mix[k:] += room[:-k, ::-1 if i%2 else 1] * (.39*.71**i)
mix=sosfilt(butter(2,34,btype='highpass',fs=SR,output='sos'),mix,axis=0)
mix=np.tanh(1.09*mix)
fade=round(SR*1.25)
mix[-fade:]*=np.cos(np.linspace(0,np.pi/2,fade))[:,None]**2
mix[:1200]*=np.linspace(0,1,1200)[:,None]
mix*=.88 / np.abs(mix).max()

with wave.open(str(Path(sys.argv[1])), 'wb') as wav:
    wav.setparams((2,2,SR,0,'NONE','not compressed'))
    wav.writeframes(np.rint(mix*32767).astype('<i2').tobytes())

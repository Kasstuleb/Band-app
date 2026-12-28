"""Which recording plays which Fun sound.

SOURCES: short name -> (GitHub repository, commit, folder). Only freely licensed sound collections; credits.json has the
author, licence and page of every file that is used, and make_fun_pack.py refuses a file that is not in it.

TAKES: sound -> its takes. The first is the one played as a tune and with Surprise at zero, so it is the best one.
A take is one cut, or a list of (seconds, cut) laid over each other; seconds may be 'end-0.1': from the end of what came before.
A cut is 'X:file@start-end|option|option' with
  rate=1.5  faster and higher     hp=200 / lp=4000  filter     g=0.5  level     fade=0.3  fade-out in seconds
  push=3    squash the peaks
and the last item of a take may be a dict: hz=the note it is on, where the script cannot hear it; loop=(from, to), rel=where it goes on when the key is let go (seconds in the
cut), or fade=how long it takes to fade then. Sounds that are held need one.
"""

SOURCES = {
    'B': ('HoangTran0410/be-choi', '814c5fb2fc38269ae2323e71c8fcf1dbeec75842', 'public/sfx'),
    'K': ('Kakashimoto14/Klipzu', '14f4aa2db31e6bcd47ad360058b6adcdada26b52', 'android/app/src/main/assets/pads'),
    'R': ('Codemarchant/rexclaw', '71323532f38201fa3750d05db821bca826b97b9c', 'assets/audio/effects'),
    'P': ('Codemarchant/rexclaw', '71323532f38201fa3750d05db821bca826b97b9c', 'assets/audio/pets'),
    'H': ('TGWAB/bahahaha.com', '83671bc907e9e6d9c0b8b1f70906cc871c3f4522', 'public/sounds'),
    'N': ('jarkovsky/nowhere-to-be', 'fd6cce62400bdfaf5a54887bc7796d177751d76f', 'public/sounds'),
    'J': ('juggernautjake/juggernautjake.github.io', 'b5ae7969a7b0d7029e293fdeb735f4254bb053d8', 'pip/sounds/library'),
    'O': ('Onion-Alien/onion-board', '4ddd1a69e5cdbbed36efc198f233e076d13736af', 'packs/voice-sounds'),
    'I': ('boidbit/isl-vds', '892caf9af666c1e1a343a6f7bdb9ad53c37c09e6', 'public/sfx/real'),
    'E': ('EBonura/palermo-drive', 'fa3ded70df42ed1c3a28f01d205052ce457179b2', 'assets/audio'),
    'G': ('kurbaitaev/ghost-editor', 'daff16f62155f4d21877700dcc69c5b0bfb5a48f', 'library/sfx'),
    'F': ('Robj1925/free-sfx-library', '813cc8a0956de622a273504a2d173e1462894e3b', 'sounds/lavender-cc0-sounds'),
    'S': ('Leonxlnx/issen', '20b3fdd4a235d4bf1df8492d7f7a745d119418c3', 'audio/sfx'),
    'C': ('conorheaney/refrakt', '209f90b436aa0b2090d3cc6c6c58375c3a2a991b', 'src/gameplay/ambience'),
    'A': ('FoundationGames/Automobility', 'e43f78b12786fd0c490b4fa2356a324b57290994', 'common/src/main/resources/assets/automobility/sounds'),
    'Q': ('shotah/penguin_pass', '1badc09465df5dce30d72238577f1757e595c417', 'godot/assets/sfx'),
    'D': ('fannar55/dino', 'dbe5f84b40a0ba5082e8fa62ed1284e51f6842c2', 'remake/assets/audio/hatid/hljod'),
    'L': ('Lulu04/LittleRedRidingHood', 'dcda9780558dc63b3b7107e609e83a326430ab47', 'Binary/Data/Sounds'),
    'W': ('webdevcody/survive-the-night-fps', '9e32eb4514c27d6e418718b9ef3b7fe13297ac0e', 'client/audio/samples'),
    'M': ('alessandro-benvenuti/TamaRiki', 'fe7ba80612cce5a56cec6487a328cd3432fbb0ba', 'suoni'),
    'Y': ('sonic-pi-net/sonic-pi', '308b0d89a9dfd7d02c2af66319b744ef3b310a7b', 'etc/samples'),
    'V': ('sgossner/VSCO-2-CE', '52ceb8232052f43e60090dbdccc6eff7d0252ac2', ''),
}

SLIME = 'F:40-cc0-water-splash-slime-sfx/'
SFX = 'F:100-CC0-SFX/'
WOOD = 'F:100-CC0-wood-metal-SFX/'
FALL = 'F:75-cc0-breaking-falling-hit-sfx/bfh1_'
TPT = 'V:Brass/Trumpet/stac/Sum_SHTrumpet_stac_'
PIZZ = 'V:Strings/Cello Section/pizzT/pizzT_'


def _laugh(note, rates, gap, rr):
    """A trumpet that laughs: the same short note, stepping down."""
    return [(i * gap, f'{TPT}{note}_v3_rr{1 + (i + rr) % 2}@0-0.6|rate={r}|fade=0.06') for i, r in enumerate(rates)]


def _tiptoe(steps, gap):
    return [(i * gap, f'{PIZZ}{n}_v2_RR{1 + i % 2}@0-0.7|rate={r}|fade=0.3') for i, (n, r) in enumerate(steps)]


TAKES = {
    # ---- horns
    'Air horn': [['K:real_horn', dict(loop=(0.8, 2.4), rel=2.55)]],
    'Party horn': ['R:party-horn', 'D:blower@0-1.2'],
    'Clown horn': ['H:clown-horn@0.12-0.7', 'R:honk@0.03-0.31', 'G:cc0-bike-honk', 'R:honk@0.52-1.11'],
    'Car horn': ['N:horn-beep@0.12-0.5', 'B:horn-1', 'B:horn-2', 'B:horn-4'],
    'Truck horn': [['K:truck_horn', dict(loop=(0.25, 1.15), rel=1.25)], ['N:horn-air@0.44-2.48', dict(loop=(0.5, 1.2), rel=1.3)]],
    'Foghorn': [['C:fog/sfx/foghorn-far@1.05-7', dict(loop=(0.8, 2.4), rel=2.5)], ['C:fog/sfx/foghorn-echo@1.3-5.6', dict(loop=(0.7, 1.9), rel=2.0)]],
    'Train whistle': ['B:train-2', 'B:train-0'],
    'Vuvuzela': [['K:vuvuzela@0.2-1.28', dict(loop=(0.46, 0.78), rel=0.8)]],
    'Sad trombone': ['K:trombone'],
    'Fanfare': ['K:fanfare', 'R:tada'],
    # ---- comedy
    'Ahooga': ['A:klaxon_horn'],
    'Party blower': ['D:blower', 'R:party-horn|rate=1.35'],
    'Kazoo': [['K:kazoo@0.93-2.5', dict(loop=(0.42, 0.95), rel=1.0)]],
    'Whoopee cushion': ['R:whoopee-cushion'],
    'Ratchet': [['Q:ratchet@0-3', dict(loop=(0.3, 2.6), fade=0.06)], ['M:wheel', dict(loop=(0.2, 1.8), fade=0.06)]],
    'Slip and crash': [
        [(0, 'R:slide-whistle-down|fade=0.03'), ('end-0.02', WOOD + 'metal_falling_01|g=1.2'), ('end-0.75', SFX + 'dishes_02|g=0.8')],
        [(0, 'H:slide-whistle@0.1-2.17|rate=1.6|fade=0.03'), ('end-0.02', FALL + 'metal_falling_02|g=1.2'), ('end-0.6', FALL + 'glass_falling_01|g=0.7')],
    ],
    'Tiptoe': [
        _tiptoe([('C3', 1), ('E3', 0.944), ('C3', 1), ('E3', 1.122), ('C3', 1), ('E3', 0.944)], 0.17),
        _tiptoe([('E3', 1.122), ('E3', 0.944), ('C3', 1), ('E3', 0.944), ('C3', 1), ('B1', 1)], 0.17),
    ],
    'Bonk': ['R:bonk', 'E:bonk1'],
    'Magic twinkle': ['R:magic-sparkle', 'J:magic_chimes_short'],
    'Trumpet laugh': [_laugh('A#3', (1, 0.944, 0.891, 0.841, 0.794), 0.135, 0), _laugh('D4', (0.891, 1, 0.944, 0.841, 0.749), 0.125, 1)],
    # ---- party
    'Applause': [['K:cheer@0-7.3', dict(loop=(1.2, 5.4), rel=5.6)], ['R:applause', dict(loop=(0.6, 3.2), rel=3.3)]],
    'Wolf whistle': ['K:whistle', 'J:people_whistle_finger'],
    'Laugh': ['K:man_laugh@0-1.39', 'K:woman_laugh', 'J:people_laugh_man_hearty', 'J:people_laugh_man_chuckle'],
    'Cork pop': ['R:pop'],
    'Firework': ['K:fireworks@0-1.28', 'D:firework-2', 'K:fireworks@2.8-3.67'],
    'Slide up': ['R:slide-whistle-up'],
    'Slide down': ['R:slide-whistle-down', 'H:slide-whistle@0.1-2.17'],
    'Ba-dum-tss': ['R:rimshot', 'H:rimshot'],
    'Ding': ['R:ding', 'M:ding'],
    'Buzzer': [['K:buzzer@0-1.05', dict(loop=(0.12, 0.92), fade=0.05)]],
    # ---- cartoon
    'Boing': ['J:toon_boing_jaw_harp', 'J:toon_jump'],
    'Zap': ['S:zap_dash__freesound_136542', 'L:electric-zap', 'S:elec_crackle__freesound_396470@4.31-5.06'],
    'Whoosh': ['K:whoosh', 'J:fight_swish_bamboo_fast', 'J:fight_swish_stick'],
    'Splat': [SLIME + 'slime_01', 'J:bugs_worm_squish', SLIME + 'slime_07'],
    'Bubbles': [SLIME + 'loop_bubbles_02@0-1.4|fade=0.2', SLIME + 'loop_bubbles_1@0-1.4|fade=0.2'],
    'Squeaky toy': ['K:squeak'],
    'Bomb drop': [
        [(0, 'H:slide-whistle@0.1-2.17|rate=0.95|fade=0.05'), ('end', 'S:explosion__freesound_259300@0-2.6|g=1.5|fade=0.8')],
        [(0, 'R:slide-whistle-down|rate=0.75|fade=0.05'), ('end', 'S:explosion__freesound_760509@0-2.6|g=1.5|fade=0.8')],
    ],
    'Siren': ['B:siren-4', 'B:siren-0'],
    # ---- voices
    'Duck talk': ['J:bird_ducks_talking', 'O:commons/f/f1/Ducks_snatching@0-1.6', 'N:quack1'],
    'Chipmunk': ['K:lets_go|rate=1.75', 'G:cc0-oh-no-voice|rate=1.8', 'K:hello|rate=1.75'],
    'Giggle': ['K:giggle', 'J:people_giggle_girl', 'K:baby_laugh@0-2.2'],
    'Evil laugh': ['R:evil-laugh', 'K:evil_laugh', 'K:witch@0-4'],
    'Uh-oh': ['K:uh_oh'],
    'Wheee': ['J:people_yay'],
    'Yoo-hoo': ['K:hoo_hoo@0-1.87'],
    'Wow': ['K:wow', 'G:cc0-wow-voice'],
    'Ouch': ['G:cc0-oof-voice', 'J:people_effort_grunt'],
    'Grumble': ['J:people_hum_doubt_man', 'J:people_sigh_man_grunty', 'J:people_effort_swing_grunt'],
    # ---- body
    'Fart': ['O:freesound/645/645339_5487341-hq', 'O:freesound/163/163386_2943714-hq', 'K:fart', 'O:bigsoundbank/1031'],
    'Long fart': [['O:freesound/202/202528_2737063-hq@10.63-12.43', dict(loop=(0.35, 1.2), rel=1.3)], ['O:freesound/202/202528_2737063-hq@6.37-8.09', dict(loop=(0.35, 1.1), rel=1.2)]],
    'Squeaker': ['O:freesound/732/732936_15881540-hq@0.97-1.69', 'O:freesound/732/732936_15881540-hq@1.95-2.56'],
    'Wet fart': ['O:freesound/640/640804_2628301-hq@0-1.05', 'O:freesound/183/183551_2558531-hq@0-2'],
    'Tiny toot': ['O:bigsoundbank/0241', 'O:bigsoundbank/0240', 'O:freesound/874/874487_5287430-hq'],
    'Burp': ['Y:misc_burp', 'K:burp', 'F:80-CC0-creature-SFX/burp_01', 'F:80-CC0-creature-SFX/burp_02'],
    'Raspberry': ['J:toon_raspberry', 'J:../worm_raspberry_1'],
    'Snore': ['K:snore@0-2.31', 'K:snore@2.62-4.73', 'J:../snore_2'],
    'Kiss': ['R:kiss', 'K:smooch', 'K:kiss', 'J:people_kiss_peck'],
    # ---- farm
    'Dog': [['J:dog_bark_single', dict(hz=563)], 'B:bark-1@0-0.8', 'B:bark-0@0-0.36', 'B:bark-2@0-1'],
    'Little dog': ['P:bark-1', 'P:bark-2', 'B:bark-4@0-0.85', 'B:bark-3@0-0.56'],
    'Cat': ['P:meow-1', 'P:meow-2', 'P:meow-3', 'J:cat_meow_short', 'K:cat'],
    'Cow': ['O:bigsoundbank/2385@1.08-3.12', 'O:bigsoundbank/2386@0.4-2.32', 'O:bigsoundbank/2382@0.64-2.33', 'N:moo1'],
    'Sheep': ['O:bigsoundbank/2343', 'O:bigsoundbank/2348', 'O:bigsoundbank/2349', 'N:baa2'],
    'Pig': ['J:farm_pig_oink', 'N:oink1', 'O:freesound/652/652361_9855978-hq@0-1.2'],
    'Horse': ['P:neigh', 'B:horse-1', 'K:horse'],
    'Rooster': ['K:rooster', 'J:bird_rooster_morning', 'I:rooster-dawn'],
    'Duck': ['K:quack', 'N:quack2', 'B:quack-3@0-1.16'],
    'Chicken': ['B:cluck-0', 'B:cluck-1', 'N:cluck2', 'J:bird_hen_cluck'],
    # ---- zoo
    'Donkey': ['O:bigsoundbank/1549@3.45-7.45', 'O:bigsoundbank/1550@0.2-4.85'],
    'Goat': ['J:farm_goat_bleat@0-0.82', 'J:farm_goat_buck', 'B:goat-1@0-0.65', 'O:bigsoundbank/0280@0-1.5'],
    'Turkey': ['J:bird_turkey_gobble@0.1-1.22', 'J:bird_turkey_gobble@1.35-2'],
    'Goose': ['J:bird_goose_honk', 'N:honk2|hp=180'],
    'Seagull': ['N:gull1', 'M:gull@0-2.5', 'N:gull2'],
    'Lion': ['B:roar-1', 'B:roar-2', 'I:lion-roar', 'B:roar-4'],
    'Mosquito': [['J:bugs_bee_buzz@0.15-1.5|rate=2.3|hp=300', dict(loop=(0.08, 0.5), fade=0.08)]],
    'Mouse': ['J:farm_mouse_squeak', 'B:squeak-0@0-0.6', 'J:toon_squeak_mouse_cartoon'],
    'Parrot': ['P:squawk-1', 'P:squawk-2', 'B:parrot-2', 'B:parrot-3'],
    'Woodpecker': ['N:woodpecker1@0.27-1.43', 'N:woodpecker2', 'J:bird_woodpecker_taps'],
    # ---- wild
    'Frog': ['P:ribbit-1', 'P:ribbit-2', 'J:farm_frog_croak@0-0.76', 'B:frog-1'],
    'Owl': ['P:hoot', 'N:hoot2@0.4-2.45', 'B:owl-1'],
    'Wolf': [['N:howl3@0.2-7.8', dict(loop=(3.8, 5.4), rel=5.55)], ['W:wolf_howl@17.7-27.2', dict(loop=(5.3, 6.7), rel=6.85)]],
    'Crow': ['Y:misc_crow', 'J:bird_crow_double_caw@0-0.95'],
    'Songbird': ['J:bird_robin_song', 'J:bird_blackbird_song', 'J:bird_chaffinch', 'B:chirp-3'],
    'Cuckoo': ['J:house_cuckoo_clock@1.55-2.04|hp=600|fade=0.08', 'J:house_cuckoo_clock@2.17-2.76|hp=600|fade=0.08'],
    'Cricket': ['J:bugs_cricket_two_chirps', 'K:crickets@0-1.5', 'G:cc0-cricket-chirp'],
    'Bee': [['J:bugs_bumblebee@0.1-3.4', dict(loop=(1.0, 2.9), fade=0.12)], ['J:bugs_bee_buzz@0.2-2.3', dict(loop=(0.25, 1.5), rel=1.6)]],
    'Elephant': ['I:elephant-trumpet', 'P:trumpet'],
    'Monkey': ['B:monkey-0', 'B:monkey-1', 'I:monkeys@1.7-2.7'],
    # ---- crashes
    'Glass smash': ['K:glass', 'S:glass_shatter__freesound_453499@1-2.25', 'S:glass_shatter__freesound_221528@0.3-1.2', 'E:glass2'],
    'Car crash': ['E:crash-heavy1', 'E:crash-heavy2'],
    'Pots and pans': [WOOD + 'metal_falling_01', FALL + 'metal_falling_02', FALL + 'metal_falling_04', 'J:kitchen_metal_pot_rpg'],
    'Explosion': ['S:explosion__freesound_259300@0-4', 'S:explosion__freesound_760509@0-4'],
    'Door slam': [SFX + 'slam_01', SFX + 'slam_03', 'J:house_screen_door_slam@0-0.6', SFX + 'slam_07'],
    'Tumble': [[(0, FALL + 'falling_01'), ('end-0.25', 'J:obj_wooden_blocks_fall')], FALL + 'falling_04', FALL + 'rock_falling_03'],
    'Timber': ['W:tree_fall@0-4.5', 'J:nature_tree_falling'],
    'Punch': ['J:fight_whack_bag_two|push=2.5', FALL + 'hit_02', FALL + 'hit_06'],
    'Clang': ['G:cc0-metal-clang', 'E:sign-metal', 'E:pole-metal'],
    'Dishes': [SFX + 'dishes_01', 'J:kitchen_dishes_clink@0-1.06', SFX + 'dishes_04'],
    # ---- nature: long loops, so one take each
    'Rain': [['J:weather_rain_terrace_loop@0.5-10', dict(loop=(0.8, 8.6), fade=0.6)]],
    'Downpour': [['C:rain/sfx/rain-heavy@2-12|push=4', dict(loop=(0.8, 9), fade=0.6)]],
    'Wind': [['J:weather_wind_tall_grass_loop@0-11', dict(loop=(0.8, 10), fade=0.7)]],
    'Howling wind': [['J:weather_wind_chimney_loop@0-13', dict(loop=(0.8, 12), fade=0.7)]],
    'Fire': [['J:fire_campfire_night_loop@0-10|hp=60', dict(loop=(0.8, 9), fade=0.5)]],
    'Thunder': ['R:thunder', 'J:weather_thunder_clap', 'C:rain/sfx/thunder-distant-2@0.4-6'],
    'Sea waves': [['E:sea@0-14', dict(loop=(1, 13), fade=0.8)]],
    'Stream': [['J:water_stream_loop@0-9', dict(loop=(0.8, 8), fade=0.5)]],
    'Night': [['J:bugs_insects_frogs_night_loop@0-12', dict(loop=(0.8, 11), fade=0.6)]],
    'Drips': [['I:drip-pot', dict(loop=(0.5, 5.4), fade=0.3)]],
}

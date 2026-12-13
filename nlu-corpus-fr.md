# Corpus de dialogues FR — Charlie

### Simulation de vie réelle (brainstorm + feuille de route + base de tests NLU)

**But** — rassembler ~5 000 exemples d'énoncés et de dialogues en français, tels qu'un
utilisateur les dirait vraiment à un assistant de maison : du matin au soir, en cuisine,
au jardin, en partant, en rentrant, avec des enfants, des invités, des pannes.

**Règle fondatrice** — ce corpus décrit la **vie réelle**, pas les fonctionnalités
existantes. La majorité des phrases ci-dessous ne sont **pas encore comprises** par
Charlie : c'est voulu, c'est la matière première de la feuille de route.

**Provenance (référence de couverture uniquement)** — `ai/nlu/intents.yml`,
`tools/actions/impl/*`, `tools/mcp/impl/*`, `skills/*`, `cameras/modes.ts`,
`automations/compose.ts`, `tools/actions/langs/fr.json`,
`frontend/src/i18n/locales/fr.json`. Ces fichiers servent à **étiqueter** ce qui est
déjà couvert — jamais à limiter ce qu'on imagine.

## Légende des étiquettes

| Étiquette | Signification                                            |
| --------- | -------------------------------------------------------- |
| ✅        | Déjà reconnu aujourd'hui (intent NLU ou tool de l'agent) |
| 🟡        | Extension proche : même domaine, intent/tool à créer     |
| ⚪        | Hors-périmètre actuel mais réaliste (feuille de route)   |
| ⛔        | Volontairement hors-scope (à ne pas faire)               |

Format d'une ligne : `- énoncé → ✅ intent {slots}`

## Notation

- 👤 = l'utilisateur, 🏠 = Charlie.
- 🎤 = dit à un écho (voix), 💬 = tapé dans le chat ou l'app.
- Les réponses de Charlie sont reprises de `tools/actions/langs/fr.json` quand elles
  existent (elles sont donc la vraie voix de l'assistant).
- Les slots entre `{ }` reprennent le vocabulaire réel de `intents.yml`
  (`number`, `timeUnit`, `text`, `room`, `predefinedRoom`, `deviceType`, `nuance`,
  `plurial`, `state`) ou le nom du tool agent.

## Le foyer de référence

Pour que les dialogues sonnent vrai, tout le corpus tourne autour d'une même maison :

- **Les Moreau** — Léa et Marc, leurs enfants **Tom** (8 ans) et **Zoé** (5 ans), et le
  chat **Pixel**.
- **Pièces** — entrée, couloir, salon, salle à manger, cuisine, bureau, chambre
  (Léa & Marc), chambre de Tom, chambre de Zoé, salle de bain, buanderie, garage, cave,
  jardin, terrasse.
- **Appareils nommés** — Lumière du salon, Lampe du bureau, Plafonnier cuisine, Bandeau
  led chambre, Lampe de chevet Tom, Volet salon, Volet chambre, Store bureau, Clim salon,
  Radiateur chambre, Sèche-serviette salle de bain, Télé salon, Barre de son, Enceinte
  cuisine, Prise buanderie, Prise garage, Arrosage jardin, Portail, Garage, Caméra
  entrée, Caméra cuisine, Météo, Détecteur fuite buanderie, Alarme.

---

# Bloc A — Vie quotidienne & routines

## 1. Salutations, politesse, small talk, identité

> Matrice : moments de la journée × registres (tu/vous, familier, poli) × questions
> d'identité. Cible ≈ 120.

### Bonjour / bonsoir / salut

- bonjour → ✅ greet
- bonsoir → ✅ greet
- salut → ✅ greet
- coucou → ✅ greet
- hello → ✅ greet
- hey → ✅ greet
- yo → ✅ greet
- hé → ✅ greet
- bonjour Charlie → ✅ greet
- salut Charlie → ✅ greet
- bonsoir Charlie → ✅ greet
- coucou Charlie → ✅ greet
- ohé, y a quelqu'un ? → ✅ greet
- bonjour, tu es là ? → ✅ greet
- salut, ça fait longtemps → ✅ greet
- bonjour bonjour → ✅ greet
- hey, salut → ✅ greet
- bien le bonjour → 🟡 greet
- bonjour à toute la maison → 🟡 greet
- salut tout le monde → 🟡 greet
- coucou la maison → 🟡 greet
- bonjour, je rentre → 🟡 greet
- salut, me revoilà → 🟡 greet
- bonsoir, on est rentrés → 🟡 greet
- hey Charlie, tu m'entends ? → ✅ greet
- allô ? → 🟡 greet
- t'es réveillé ? → 🟡 greet
- t'es là Charlie ? → 🟡 greet
- réveille-toi → 🟡 greet
- bonjour, on peut parler ? → 🟡 greet
- salut, t'as une minute ? → 🟡 greet

### Comment ça va / petites phrases

- comment tu vas ? → ✅ howAreYou
- comment ça va ? → ✅ howAreYou
- tu vas bien ? → ✅ howAreYou
- ça va ? → ✅ howAreYou
- tu vas comment ? → ✅ howAreYou
- alors, quoi de neuf ? → 🟡 howAreYou
- ça va bien aujourd'hui ? → 🟡 howAreYou
- tu as passé une bonne journée ? → 🟡 howAreYou
- comment s'est passée ta journée ? → 🟡 howAreYou
- t'as bien dormi ? → 🟡 howAreYou
- ça va mieux ? → 🟡 howAreYou
- pas trop fatigué ? → 🟡 howAreYou
- tu tiens le coup ? → 🟡 howAreYou
- tout va bien de ton côté ? → 🟡 howAreYou
- ça boume ? → 🟡 howAreYou
- alors, cette journée ? → 🟡 howAreYou

### Qui es-tu / qui suis-je

- qui es-tu ? → ✅ whoAreYou
- tu es qui ? → ✅ whoAreYou
- c'est qui ? → ✅ whoAreYou
- c'est quoi Charlie ? → ✅ whoAreYou
- tu es Charlie ? → ✅ whoAreYou
- comment tu t'appelles ? → ✅ whoAreYou
- tu peux faire quoi ? → 🟡 whoAreYou
- qu'est-ce que tu sais faire ? → 🟡 whoAreYou
- tu es une IA ou un humain ? → ⚪ whoAreYou
- qui t'a fabriqué ? → ⚪ whoAreYou
- tu es où, physiquement ? → ⚪ whoAreYou
- tu es connecté à internet ? → ⚪ whoAreYou
- est-ce que tu m'écoutes tout le temps ? → ⚪ vie-privee
- tu stockes mes conversations ? → ⚪ vie-privee
- mes données partent où ? → ⚪ vie-privee
- qui suis-je ? → ✅ whoAmI
- tu sais qui je suis ? → ✅ whoAmI
- tu me reconnais ? → ✅ whoAmI
- c'est qui qui parle ? → ✅ whoAmI
- tu sais qui est à la maison ? → 🟡 whoAmI
- tu reconnais ma voix ? → 🟡 whoAmI
- tu sais combien on est ? → 🟡 whoAmI
- tu reconnais Marc ou moi ? → 🟡 whoAmI
- tu sais qui est dans le salon ? → 🟡 whoAmI
- c'est moi ou c'est Léa ? → 🟡 whoAmI

### Merci, au revoir, confirmations

- merci → ✅ thanks
- merci beaucoup → ✅ thanks
- merci bien → ✅ thanks
- thanks → ✅ thanks
- thank you → ✅ thanks
- merci Charlie → ✅ thanks
- super, merci → ✅ thanks
- nickel, merci → ✅ thanks
- merci, c'est gentil → ✅ thanks
- merci quand même → ✅ thanks
- au revoir → ✅ goodbye
- bonne nuit → ✅ goodbye
- à plus → ✅ goodbye
- à bientôt → ✅ goodbye
- bye → ✅ goodbye
- ciao → ✅ goodbye
- à demain → ✅ goodbye
- à tout à l'heure → ✅ goodbye
- bonne journée → 🟡 goodbye
- bonne soirée → 🟡 goodbye
- fais de beaux rêves → 🟡 goodbye
- on se reparle demain → 🟡 goodbye
- je file, à plus → 🟡 goodbye
- à la prochaine → 🟡 goodbye
- je te laisse → 🟡 goodbye
- oui → ✅ confirm
- d'accord → ✅ confirm
- ok → ✅ confirm
- vas-y → ✅ confirm
- parfait → ✅ confirm
- exactement → ✅ confirm
- oui c'est ça → ✅ confirm
- ouais → ✅ confirm
- carrément → ✅ confirm
- tout à fait → 🟡 confirm
- c'est exact → 🟡 confirm
- nickel → 🟡 confirm
- oui, envoie → 🟡 confirm
- c'est bien ça → 🟡 confirm
- non → ✅ deny
- non merci → ✅ deny
- non pas → ✅ deny
- je ne veux pas → ✅ deny
- non, laisse → ✅ deny
- pas maintenant → 🟡 deny
- pas tout de suite → 🟡 deny
- non c'est bon → ✅ deny
- laisse tomber → ✅ pauseDevice
- oublie → ✅ pauseDevice
- annule tout → 🟡 deny
- non, plutôt pas → 🟡 deny
- bof, non → 🟡 deny

### Blagues, taquineries, conversation

- raconte-moi une blague → ⚪ divertissement
- tu connais une bonne blague ? → ⚪ divertissement
- dis-moi quelque chose d'intéressant → ⚪ divertissement
- chante-moi quelque chose → ⚪ divertissement
- tu as des sentiments ? → ⚪ conversation
- tu penses quoi de moi ? → ⚪ conversation
- tu m'aimes bien ? → ⚪ conversation
- tu t'ennuies jamais ? → ⚪ conversation
- tu dors la nuit ? → ⚪ conversation
- tu rêves ? → ⚪ conversation
- raconte-moi une histoire → ⚪ divertissement
- raconte une histoire à Zoé → 🟡 histoire-enfant
- c'est quoi ton film préféré ? → ⚪ conversation
- tu écoutes de la musique ? → ⚪ conversation
- tu as une famille ? → ⚪ conversation
- bon anniversaire → ⚪ conversation
- joyeux Noël → ⚪ conversation
- bonne année → ⚪ conversation
- fais-moi rire → ⚪ divertissement
- imite un présentateur météo → ⚪ divertissement

## 2. Routine du matin / réveil

> Matrice : réveil × volets/lumières/chauffage × café × infos/météo/agenda × enfants.
> Cible ≈ 120.

### Réveil / réveille-moi

- réveille-moi à 7 heures → 🟡 setAlarm {time: 07:00}
- réveille-moi à 6h30 → 🟡 setAlarm {time: 06:30}
- mets un réveil à 7h → 🟡 setAlarm {time: 07:00}
- mets le réveil à 6h45 → 🟡 setAlarm {time: 06:45}
- réveille-moi dans 20 minutes → 🟡 setAlarm {delay: 20min}
- réveille-moi dans une heure → 🟡 setAlarm {delay: 1h}
- réveille-moi tous les jours à 7h → 🟡 setAlarm {time: 07:00, repeat: daily}
- réveille-moi en semaine à 6h50 → 🟡 setAlarm {time: 06:50, repeat: weekdays}
- réveille-moi le week-end à 9h → 🟡 setAlarm {time: 09:00, repeat: weekend}
- annule le réveil de demain → 🟡 cancelAlarm {when: demain}
- supprime tous mes réveils → 🟡 cancelAlarm {all: true}
- je n'ai pas cours demain, pas de réveil → 🟡 cancelAlarm
- un réveil doux demain → 🟡 setAlarm {gentle: true}
- réveille-moi avec de la musique douce → 🟡 setAlarm {sound: musique-douce}
- réveille-moi avec la radio → 🟡 setAlarm {sound: radio}
- mets la sonnerie du réveil plus fort → 🟡 alarmVolume {up: true}
- c'est quoi mes réveils ? → 🟡 listAlarms
- à quelle heure est mon réveil ? → 🟡 listAlarms
- snooze → 🟡 snoozeAlarm
- encore cinq minutes → 🟡 snoozeAlarm {min: 5}
- laisse-moi dormir encore un peu → 🟡 snoozeAlarm
- arrête la sonnerie → 🟡 stopAlarm
- j'ai éteint, merci → 🟡 stopAlarm
- réveille Tom à 7h30 → 🟡 setAlarm {time: 07:30, user: Tom}
- réveille Zoé à 8h → 🟡 setAlarm {time: 08:00, user: Zoé}
- ne réveille pas Zoé, elle est malade → 🟡 setAlarm {exclude: Zoé}
- réveil en douceur, volets qui s'ouvrent → 🟡 routine {matin}
- réveille-moi et allume la lumière → 🟡 routine {matin}
- réveille-moi et mets les infos → 🟡 routine {matin, news: true}

### Le matin, en pratique

- ouvre les volets → ✅ openDevice {deviceType: shutter}
- ouvre les volets du salon → ✅ openDevice {shutter, salon}
- ouvre tous les volets → ✅ openDevice {shutter, plurial}
- allume la lumière de la cuisine → ✅ turnOnDevice {light, cuisine}
- allume le plafonnier de la cuisine → ✅ turnOnDevice {light, cuisine}
- mets le chauffage à 21 → ✅ setTemperature {number: 21, deviceType: thermostat}
- mets la salle de bain à 22 → ✅ setTemperature {22, salle de bain}
- il fait froid, monte le chauffage → 🟡 temperatureUp
- monte le chauffage d'un degré → 🟡 temperatureUp {number: 1}
- baisse le chauffage de deux degrés → 🟡 temperatureDown {number: 2}
- passe le radiateur de la chambre en éco → 🟡 setPreset {eco}
- allume le sèche-serviette → ✅ turnOnDevice {switch, salle de bain}
- lance la machine à café → 🟡 startAppliance {cafe}
- fais-moi un café → 🟡 startAppliance {cafe}
- mets le café en route → 🟡 startAppliance {cafe}
- c'est quoi la météo aujourd'hui ? → ✅ askWeather
- est-ce qu'il pleut ? → ✅ askWeather
- je prends un parapluie ? → 🟡 askWeather {advice: parapluie}
- il fait combien dehors ? → ✅ askWeather
- est-ce qu'il gèle ce matin ? → 🟡 askWeather
- mets les infos du matin → 🟡 newsBriefing
- lis-moi les gros titres → 🟡 newsBriefing
- c'est quoi mes rendez-vous aujourd'hui ? → 🟡 agenda {when: today}
- qu'est-ce que j'ai ce matin ? → 🟡 agenda {when: matin}
- rappelle-moi de prendre les clés → 🟡 reminder {text: "prendre les clés"}
- dis-moi l'heure → ✅ askTime
- quel jour on est ? → ✅ askDate
- c'est quoi le programme de Tom aujourd'hui ? → 🟡 agenda {user: Tom}
- est-ce que l'école est fermée ? → ⚪ info-externe
- préviens Tom qu'il est l'heure → 🟡 announce {target: Tom}
- annonce le petit-déjeuner → 🟡 announce
- tout le monde debout ! → 🟡 announce
- prépare la maison pour le matin → 🟡 routine {matin}
- c'est l'heure de se lever → 🟡 routine {matin}
- mets une ambiance douce au salon → 🟡 setScene {salon, douce}
- mets la lumière tamisée dans la cuisine → 🟡 setScene {cuisine, tamisée}
- allume la radio dans la cuisine → ⚪ radio
- mets France Inter → ⚪ radio {station: France Inter}
- mets la radio sur RTL → ⚪ radio
- mets de la musique douce → ✅ playMusic {text: "musique douce"}
- joue la playlist du matin → ✅ playMusic {text: "playlist du matin"}
- mets ma playlist réveil → ✅ playMusic {text: "playlist réveil"}
- baisse le son de la cuisine → ✅ volumeDown {speaker, cuisine}
- monte un peu le volume → ✅ volumeUp {speaker}

## 3. Départ & mode absence

> Matrice : annonce du départ × extinction générale × sécurité × annonces/notifs.
> Cible ≈ 110.

### On part / je sors

- je pars → 🟡 mode {absent}
- je m'en vais → 🟡 mode {absent}
- on part → 🟡 mode {absent}
- on sort → 🟡 mode {absent}
- on y va → 🟡 mode {absent}
- je file au travail → 🟡 mode {absent}
- je vais au bureau → 🟡 mode {absent}
- j'emmène les enfants à l'école → 🟡 mode {absent}
- on part en week-end → 🟡 mode {vacances}
- on part une semaine → 🟡 mode {vacances}
- on part en vacances deux semaines → 🟡 mode {vacances}
- mets la maison en absence → 🟡 mode {absent}
- active le mode absent → 🟡 mode {absent}
- mode absence → 🟡 mode {absent}
- on n'est pas là ce soir → 🟡 mode {absent}
- on rentre tard → 🟡 mode {absent}
- je reviens dans deux heures → 🟡 mode {absent, until: 2h}
- on rentre vers 19h → 🟡 mode {absent, until: 19h}
- je suis de retour à midi → 🟡 mode {absent, until: 12h}
- je vais chercher Zoé à l'école → 🟡 mode {absent, short: true}

### Ce qu'on fait en partant

- éteins tout → ✅ turnOffDevice {plurial}
- éteins toutes les lumières → ✅ turnOffDevice {light, plurial}
- éteins les lumières → ✅ turnOffDevice {light, plurial}
- coupe tout le chauffage → ✅ turnOffDevice {thermostat, plurial}
- baisse tous les chauffages → 🟡 temperatureDown {plurial}
- mets le chauffage en éco → 🟡 setPreset {eco}
- mets le chauffage en hors gel → 🟡 setPreset {hors-gel}
- baisse le chauffage à 16 → ✅ setTemperature {16, thermostat}
- ferme les volets → ✅ closeDevice {shutter, plurial}
- ferme tous les volets → ✅ closeDevice {shutter, plurial}
- ferme les volets du salon → ✅ closeDevice {shutter, salon}
- ferme les stores → ✅ closeDevice {shutter, plurial}
- coupe la télé → ✅ turnOffDevice {tv}
- éteins la télé du salon → ✅ turnOffDevice {tv, salon}
- coupe la musique → ✅ pauseDevice {text: musique}
- éteins la clim → ✅ turnOffDevice {thermostat}
- éteins le ventilateur → ✅ turnOffDevice {thermostat, text: ventilateur}
- éteins tout le premier étage → 🟡 turnOffDevice {floor: étage}
- éteins tout le rez-de-chaussée → 🟡 turnOffDevice {floor: rdc}
- éteins la buanderie → ✅ turnOffDevice {text: buanderie}
- éteins le garage → ✅ turnOffDevice {text: garage}
- coupe la prise du fer à repasser → ✅ turnOffDevice {switch, text: "fer à repasser"}
- t'as éteint le four ? → ✅ deviceStateQuery {text: four}
- est-ce que le fer est débranché ? → 🟡 deviceStateQuery {text: fer}

### Sécurité & verrouillage

- ferme le portail → ✅ closeDevice {text: portail}
- ouvre le portail → ✅ openDevice {text: portail}
- ferme la porte du garage → ✅ closeDevice {text: garage}
- verrouille les portes → 🟡 lockDoors
- ferme à clé la porte d'entrée → 🟡 lockDoor {entrée}
- mets l'alarme → 🟡 alarmOn
- active l'alarme en partant → 🟡 alarmOn {mode: absent}
- mets l'alarme en mode nuit → 🟡 alarmOn {mode: nuit}
- désactive l'alarme → 🟡 alarmOff
- je suis le dernier, mets l'alarme → 🟡 alarmOn
- allume les caméras → 🟡 cameraArm
- surveille la maison pendant qu'on est partis → 🟡 cameraArm
- préviens-moi si quelqu'un approche → 🟡 alert {camera: entrée}
- envoie-moi une notif si mouvement au jardin → 🟡 alert {motion: jardin}
- mets en marche le détecteur de fuite → 🟡 sensorArm {fuite}
- coupe l'arrosage, on part → ✅ turnOffDevice {text: arrosage}
- désactive l'arrosage pendant les vacances → 🟡 schedule {arrosage, pause}

### Annonces & notifications en partant

- préviens Marc que je suis partie → 🟡 notify {to: Marc}
- dis à Léa que je pars → 🟡 notify {to: Léa}
- envoie un message à Marc → 🟡 message {to: Marc}
- annonce que je pars → 🟡 announce
- préviens-moi si la porte s'ouvre → 🟡 alert {door: entrée}
- envoie-moi un push quand les enfants rentrent → 🟡 alert {user: enfants}
- notifie-moi si quelqu'un sonne → 🟡 alert {doorbell: true}
- envoie un mail à la nounou → ⚪ message {canal: email}
- appelle un taxi → ⚪ appel-externe
- commande un Uber → ⚪ appel-externe

## 4. Retour & arrivée

> Matrice : retour × rallumage × ambiance × enfants/courses × animaux/plantes.
> Cible ≈ 100.

### On rentre

- je suis rentré → 🟡 mode {present}
- on est rentrés → 🟡 mode {present}
- je rentre → 🟡 mode {present}
- me voilà → 🟡 mode {present}
- on est là → 🟡 mode {present}
- on est de retour → 🟡 mode {present}
- fin du mode absent → 🟡 mode {present}
- désactive le mode absent → 🟡 mode {present}
- je suis à la maison → 🟡 mode {present}
- je viens d'arriver → 🟡 mode {present}
- on est rentrés plus tôt que prévu → 🟡 mode {present}

### Ce qu'on fait en rentrant

- allume la lumière de l'entrée → ✅ turnOnDevice {light, entrée}
- allume les lumières du salon → ✅ turnOnDevice {light, salon, plurial}
- mets une ambiance cosy → 🟡 setScene {cosy}
- mets une ambiance cocooning au salon → 🟡 setScene {salon, cocooning}
- mets le chauffage à 20 → ✅ setTemperature {20}
- remonte le chauffage → 🟡 temperatureUp
- ouvre les volets du salon → ✅ openDevice {shutter, salon}
- remonte les stores → ✅ openDevice {shutter, plurial}
- mets de la musique → ✅ playMusic
- allume la télé → ✅ turnOnDevice {tv}
- mets la télé sur le journal → 🟡 tvChannel {journal}
- mets le film qu'on regardait → 🟡 resume {media}
- reprends la musique → 🟡 control-music {command: resume}
- remets ce qu'on écoutait → 🟡 control-music {command: resume}
- enlève l'alarme → 🟡 alarmOff
- désactive la surveillance → 🟡 cameraDisarm
- éteins le mode intrusion → 🟡 alarmOff
- je rentre, plus besoin de surveiller → 🟡 cameraDisarm

### Sacs, courses, enfants

- j'ai fait les courses, coche tout → 🟡 manage-shopping-list {action: uncheck}
- j'ai tout pris, vide le panier → 🟡 manage-shopping-list {action: finish}
- regarde ce que j'ai rapporté → ⚪ vision {panier}
- qu'est-ce qu'il reste à acheter ? → ✅ askShoppingList
- est-ce que les enfants sont rentrés ? → 🟡 presence {enfants}
- où est Tom ? → 🟡 presence {user: Tom}
- Zoé est dans sa chambre ? → 🟡 presence {user: Zoé, room: chambre}
- il y a quelqu'un à la maison ? → 🟡 presence
- qui est là ? → 🟡 presence
- est-ce que quelqu'un est passé ? → 🟡 history {doorbell}
- il y a eu des colis ? → 🟡 packages
- montre-moi la caméra de l'entrée → 🟡 describe-camera {entrée}
- tout s'est bien passé aujourd'hui ? → 🟡 summary {day}
- résume la journée → 🟡 summary {day}
- quoi de neuf depuis ce matin ? → 🟡 summary {day}

### Le chat, les plantes, le jardin

- Pixel a mangé ? → 🟡 petFeed {status}
- nourris le chat → 🟡 petFeed {chat}
- sors le chien → 🟡 petDoor {out}
- il faut arroser les plantes → 🟡 reminder {text: arroser}
- lance l'arrosage du jardin → ✅ turnOnDevice {text: arrosage}
- arrose la terrasse dix minutes → 🟡 irrigation {terrasse, 10min}
- la piscine est à combien ? → ⚪ poolTemp
- chauffe la piscine → ⚪ poolHeat
- il pleut, coupe l'arrosage → 🟡 irrigation {off: true}

## 5. Soir & coucher

> Matrice : annonce du coucher × extinction × veilleuses/minuteurs × vérifs × lendemain.
> Cible ≈ 110.

### Bonne nuit / coucher

- bonne nuit → ✅ goodbye
- on va se coucher → 🟡 mode {nuit}
- je vais me coucher → 🟡 mode {nuit}
- on monte se coucher → 🟡 mode {nuit}
- mode nuit → 🟡 mode {nuit}
- mets la maison en mode nuit → 🟡 mode {nuit}
- prépare la nuit → 🟡 routine {nuit}
- éteins tout pour la nuit → ✅ turnOffDevice {plurial}
- éteins toutes les lumières → ✅ turnOffDevice {light, plurial}
- éteins les lumières du bas → 🟡 turnOffDevice {floor: rdc}
- éteins le salon → ✅ turnOffDevice {salon}
- coupe la télé → ✅ turnOffDevice {tv}
- ferme les volets → ✅ closeDevice {shutter, plurial}
- ferme tous les volets → ✅ closeDevice {shutter, plurial}
- baisse le chauffage pour la nuit → 🟡 setPreset {nuit}
- mets le chauffage à 17 → ✅ setTemperature {17}
- baisse le chauffage à 18 → ✅ setTemperature {18}
- allume la veilleuse de Zoé → 🟡 setScene {chambre-Zoé, veilleuse}
- éteins la veilleuse → ✅ turnOffDevice {text: veilleuse}
- baisse la lumière de la chambre → ✅ brightnessDown {light, chambre}
- mets la lumière de la chambre au minimum → ✅ setBrightness {number: 5, light, chambre}
- mets la lampe de chevet à 20% → ✅ setBrightness {20, light, chambre}
- allume la lampe de chevet → ✅ turnOnDevice {light, text: "lampe de chevet"}
- mets un minuteur de 20 minutes → ✅ setTimer {number: 20, timeUnit: min}
- éteins la musique dans 15 minutes → 🟡 sleepTimer {15min}
- arrête la musique après 30 minutes → 🟡 sleepTimer {30min}
- mets un minuteur de sommeil de 30 minutes → 🟡 sleepTimer {30min}
- verrouille les portes pour la nuit → 🟡 lockDoors
- mets l'alarme en mode nuit → 🟡 alarmOn {mode: nuit}
- active la surveillance de nuit → 🟡 cameraArm {mode: nuit}
- désactive la surveillance de nuit → 🟡 cameraDisarm
- vérifie que tout est éteint → 🟡 check {all-off}
- est-ce que tout est éteint ? → 🟡 check {all-off}
- t'as fermé le garage ? → ✅ deviceStateQuery {text: garage}
- est-ce que le portail est fermé ? → ✅ deviceStateQuery {text: portail, state: fermé}
- tout est fermé en bas ? → 🟡 check {doors}
- il reste une lumière allumée ? → 🟡 check {lights-on}
- éteins ce qui reste allumé → 🟡 turnOffDevice {left-on: true}
- baisse le volume de la télé → ✅ volumeDown {tv}
- coupe le son → 🟡 mute {tv}
- mets les infos de demain matin → 🟡 newsBriefing {when: demain}
- qu'est-ce qu'il y a demain ? → 🟡 agenda {when: demain}
- rappelle-moi de sortir les poubelles → 🟡 reminder {text: "sortir les poubelles"}
- rappelle-moi le rendez-vous de demain → 🟡 reminder {when: demain}
- préviens-moi demain à 7h → 🟡 reminder {time: 07:00}
- mets le réveil à 6h30 → 🟡 setAlarm {time: 06:30}
- mets un réveil doux → 🟡 setAlarm {gentle: true}
- bonne nuit, éteins tout → 🟡 routine {nuit}
- dors bien → ⚪ conversation
- fais de beaux rêves → 🟡 goodbye
- à demain → ✅ goodbye
- mets la maison au calme → 🟡 setScene {calme}

## 6. Modes de maison & scènes

> Matrice : modes de vie (cinéma, lecture, fête, vacances…) × ambiances/couleurs ×
> scènes composées. Cible ≈ 130.

### Modes de la maison

- mode cinéma → 🟡 setScene {cinema}
- passe en mode cinéma → 🟡 setScene {cinema}
- on regarde un film → 🟡 setScene {cinema}
- mode film → 🟡 setScene {cinema}
- éteins les lumières, on regarde un film → 🟡 setScene {cinema}
- baisse les lumières pour le film → 🟡 setScene {cinema}
- ferme les volets pour le film → ✅ closeDevice {shutter, plurial}
- allume la télé et la barre de son → 🟡 setScene {cinema}
- mode lecture → 🟡 setScene {lecture}
- mets une lumière de lecture → 🟡 setScene {lecture}
- mode travail → 🟡 setScene {travail}
- je vais travailler, mets le bureau en route → 🟡 setScene {bureau, travail}
- mode télétravail → 🟡 setScene {travail}
- mets la maison en mode fête → 🟡 setScene {fete}
- mode soirée → 🟡 setScene {fete}
- on reçoit du monde → 🟡 setScene {invites}
- mode invités → 🟡 setScene {invites}
- prépare la maison pour des invités → 🟡 setScene {invites}
- mode vacances → 🟡 mode {vacances}
- on part en vacances → 🟡 mode {vacances}
- active le mode vacances → 🟡 mode {vacances}
- désactive le mode vacances → 🟡 mode {present}
- mode week-end → 🟡 setScene {weekend}
- mode cocooning → 🟡 setScene {cocooning}
- mode romantique → 🟡 setScene {romantique}
- mode détente → 🟡 setScene {detente}
- mode sport → 🟡 setScene {sport}
- mode repas → 🟡 setScene {repas}
- on passe à table → 🟡 setScene {repas}
- mets la musique du dîner → ✅ playMusic {text: "musique dîner"}
- mode ménage → 🟡 setScene {menage}
- mode nuit → 🟡 mode {nuit}
- mode matin → 🟡 routine {matin}
- mode sieste → 🟡 setScene {sieste}
- mode enfant → 🟡 setScene {enfant}
- mode jeu vidéo → 🟡 setScene {jeux}
- mode jardin → 🟡 setScene {jardin}
- mode économie d'énergie → 🟡 setScene {eco}
- mode confort → 🟡 setScene {confort}
- mode chien méchant (blague) → ⛔ setScene {???}

### Scènes & ambiances

- crée une scène « soirée » → 🟡 createScene {soiree}
- crée une ambiance tamisée au salon → 🟡 setScene {salon, tamisée}
- crée une ambiance romantique → 🟡 setScene {romantique}
- mets une lumière chaude → 🟡 setLightColor {temp: chaud}
- mets une lumière froide → 🟡 setLightColor {temp: froid}
- mets la lumière en rouge → 🟡 setLightColor {color: rouge}
- mets la lumière en bleu → 🟡 setLightColor {color: bleu}
- mets les lumières en orange pour Halloween → 🟡 setLightColor {color: orange}
- mets une couleur d'ambiance dans le salon → 🟡 setLightColor {salon, ambiance}
- fais clignoter les lumières → 🟡 lightEffect {blink}
- mets les lumières en dégradé → 🟡 lightEffect {gradient}
- synchronise les lumières avec la musique → 🟡 lightEffect {music-sync}
- mets les lumières au rythme du film → 🟡 lightEffect {tv-sync}
- éteins tout sauf la chambre → 🟡 setScene {all-off, except: chambre}
- baisse toutes les lumières de 50% → 🟡 setBrightness {50, plurial}
- mets toutes les lumières au minimum → 🟡 setBrightness {number: 5, plurial}
- allume seulement l'entrée → 🟡 setScene {only: entrée}
- mets une ambiance de Noël → 🟡 setScene {noel}
- allume la guirlande → ✅ turnOnDevice {light, text: guirlande}
- allume les guirlandes du sapin → ✅ turnOnDevice {light, text: guirlande}
- éteins la guirlande extérieure → ✅ turnOffDevice {light, text: guirlande}
- mets l'ambiance d'Halloween → 🟡 setScene {halloween}
- règle la lumière au plus doux → 🟡 setBrightness {number: 5}
- mets l'ambiance du soir → 🟡 setScene {soir}

## 7. Silence / ne pas déranger

> Matrice : couper le son × silence programmé × annonces × répétition. Cible ≈ 60.

- chut → 🟡 mute
- fais moins de bruit → 🟡 mute
- baisse le son → ✅ volumeDown {plurial}
- coupe le son → 🟡 mute
- mets-toi en sourdine → 🟡 dnd {on: true}
- mode silencieux → 🟡 dnd {on: true}
- ne me dérange pas → 🟡 dnd {on: true}
- ne me dérange pas, je travaille → 🟡 dnd {on: true, reason: travail}
- pas de notifications pendant une heure → 🟡 dnd {on: true, duration: 1h}
- coupe les notifications → 🟡 dnd {on: true}
- mets les notifications en pause → 🟡 dnd {on: true}
- réactive les notifications → 🟡 dnd {on: false}
- fin du mode silencieux → 🟡 dnd {on: false}
- tais-toi → 🟡 mute
- arrête de parler → 🟡 stopSpeaking
- arrête → ✅ pauseDevice
- stop → ✅ pauseDevice
- ça suffit → ✅ pauseDevice
- laisse tomber → ✅ pauseDevice
- oublie → ✅ pauseDevice
- ne réponds plus → 🟡 stopSpeaking
- mets la maison en silence → 🟡 dnd {on: true}
- je fais la sieste, silence → 🟡 dnd {on: true, reason: sieste}
- je dors, ne fais pas de bruit → 🟡 dnd {on: true, reason: sommeil}
- les enfants dorment → 🟡 dnd {on: true, reason: enfants}
- Zoé dort, pas de bruit → 🟡 dnd {on: true, reason: Zoé}
- baisse les annonces → 🟡 announceVolume {down: true}
- mets les annonces plus douces → 🟡 announceVolume {down: true}
- arrête les annonces → 🟡 dnd {on: true}
- reprends les annonces → 🟡 dnd {on: false}
- parle moins fort → 🟡 voice {volume: down}
- parle plus lentement → ⚪ voice {speed: down}
- répète → 🟡 repeat
- tu peux répéter ? → 🟡 repeat
- je n'ai pas entendu → 🟡 repeat
- plus fort s'il te plaît → 🟡 voice {volume: up}
- moins fort → 🟡 voice {volume: down}
- parle français → 🟡 voice {lang: fr}
- parle anglais → 🟡 voice {lang: en}

---

# Bloc B — Confort & appareils

## 8. Lumières

> Matrice : verbes (allumer/éteindre) × synonymes (lumière, lampe, plafonnier, spot,
> bandeau led, guirlande…) × pièces × registres. Cible ≈ 320.

### Allumer

- allume la lumière → ✅ turnOnDevice {deviceType: light}
- allume la lampe → ✅ turnOnDevice {light}
- allume les lumières → ✅ turnOnDevice {light, plurial}
- allume le plafonnier → ✅ turnOnDevice {light}
- allume le spot → ✅ turnOnDevice {light}
- allume la lumière du salon → ✅ turnOnDevice {light, room: salon}
- allume la lampe du salon → ✅ turnOnDevice {light, salon}
- allume le plafonnier du salon → ✅ turnOnDevice {light, salon}
- allume les lumières du salon → ✅ turnOnDevice {light, salon, plurial}
- allume la lumière de la cuisine → ✅ turnOnDevice {light, cuisine}
- allume la lampe de la cuisine → ✅ turnOnDevice {light, cuisine}
- allume les lumières de la cuisine → ✅ turnOnDevice {light, cuisine, plurial}
- allume la lumière de la chambre → ✅ turnOnDevice {light, chambre}
- allume la lampe de chevet → ✅ turnOnDevice {light, chambre}
- allume la lumière de la chambre de Tom → ✅ turnOnDevice {light, "chambre de Tom"}
- allume la lumière de la chambre de Zoé → ✅ turnOnDevice {light, "chambre de Zoé"}
- allume la lumière du bureau → ✅ turnOnDevice {light, bureau}
- allume la lampe du bureau → ✅ turnOnDevice {light, bureau}
- allume la lumière de l'entrée → ✅ turnOnDevice {light, entrée}
- allume la lumière du couloir → ✅ turnOnDevice {light, couloir}
- allume la lumière de la salle de bain → ✅ turnOnDevice {light, "salle de bain"}
- allume la lumière de la salle à manger → ✅ turnOnDevice {light, "salle à manger"}
- allume la lumière de la buanderie → ✅ turnOnDevice {light, buanderie}
- allume la lumière du garage → ✅ turnOnDevice {light, garage}
- allume la lumière de la cave → ✅ turnOnDevice {light, cave}
- allume la lumière de la terrasse → ✅ turnOnDevice {light, terrasse}
- allume les lumières du jardin → ✅ turnOnDevice {light, jardin, plurial}
- allume partout → 🟡 turnOnDevice {all: true}
- allume toutes les lumières → ✅ turnOnDevice {light, plurial}
- allume toutes les lumières de la maison → ✅ turnOnDevice {light, predefinedRoom: house}
- allume les lumières du haut → 🟡 turnOnDevice {floor: étage}
- allume les lumières du bas → 🟡 turnOnDevice {floor: rdc}
- allume-moi la lumière → ✅ turnOnDevice {light}
- mets la lumière → ✅ turnOnDevice {light}
- mets la lumière du salon → ✅ turnOnDevice {light, salon}
- mets en marche la lampe du bureau → ✅ turnOnDevice {light, bureau}
- active la lumière de la cuisine → ✅ turnOnDevice {light, cuisine}
- peux-tu allumer la lumière du salon ? → ✅ turnOnDevice {light, salon}
- allume s'il te plaît → ✅ turnOnDevice {light}
- tu peux allumer ? → ✅ turnOnDevice {light}
- il fait noir → 🟡 turnOnDevice {light, context: sombre}
- on n'y voit rien → 🟡 turnOnDevice {light}
- rallume la lumière → 🟡 turnOnDevice {light, re: true}
- remets la lumière du salon → 🟡 turnOnDevice {light, salon, re: true}
- rallume le salon → 🟡 turnOnDevice {light, salon, re: true}
- allume la lumière, j'arrive → 🟡 turnOnDevice {light}
- allume l'entrée, je rentre → 🟡 turnOnDevice {light, entrée}
- allume la cuisine, je vais cuisiner → 🟡 turnOnDevice {light, cuisine}
- allume la chambre, je vais lire → 🟡 turnOnDevice {light, chambre}
- allume le bandeau led de la chambre → ✅ turnOnDevice {light, text: "bandeau led"}
- allume le néon → ✅ turnOnDevice {light, text: neon}
- allume les spots → ✅ turnOnDevice {light, plurial}
- allume le luminaire → ✅ turnOnDevice {light}
- allume la lampe d'ambiance → ✅ turnOnDevice {light}
- allume la guirlande du salon → ✅ turnOnDevice {light, text: guirlande}
- allumez la lumière du salon → ✅ turnOnDevice {light, salon}
- pourriez-vous allumer la lumière ? → ✅ turnOnDevice {light}
- est-ce que tu peux allumer la lampe ? → ✅ turnOnDevice {light}
- allume la lumière du salon et de la cuisine → 🟡 turnOnDevice {light, rooms: [salon, cuisine]}
- allume le salon et l'entrée → 🟡 turnOnDevice {rooms: [salon, entrée]}
- allume les chambres → ✅ turnOnDevice {light, text: chambres, plurial}
- allume toutes les chambres → ✅ turnOnDevice {light, plurial}
- allume la lampe de la table basse → ✅ turnOnDevice {light, text: "table basse"}
- allume la lampe de lecture → ✅ turnOnDevice {light, text: "lampe de lecture"}
- allume le plafonnier de la salle à manger → ✅ turnOnDevice {light, "salle à manger"}
- allume les appliques → 🟡 turnOnDevice {light, text: appliques}
- allume les spots du plafond → ✅ turnOnDevice {light, plurial}
- allume la lumière sous les meubles → 🟡 turnOnDevice {light, text: "sous les meubles"}
- allume la lumière extérieure → ✅ turnOnDevice {light, text: extérieure}
- allume les lumières extérieures → ✅ turnOnDevice {light, text: extérieures, plurial}
- allume la terrasse → 🟡 turnOnDevice {light, terrasse}
- allume l'allée → 🟡 turnOnDevice {light, text: allée}
- allume la cave → ✅ turnOnDevice {light, cave}
- allume la chambre des parents → ✅ turnOnDevice {light, chambre}
- allume la chambre des enfants → 🟡 turnOnDevice {light, text: "chambre des enfants"}
- allume, on n'y voit rien → 🟡 turnOnDevice {light}
- allume tout → ✅ turnOnDevice {light, plurial}
- allume le couloir et l'escalier → 🟡 turnOnDevice {light, rooms: [couloir, escalier]}
- allume l'escalier → 🟡 turnOnDevice {light, escalier}
- allume la lumière de l'escalier → 🟡 turnOnDevice {light, escalier}

### Éteindre

- éteins la lumière → ✅ turnOffDevice {deviceType: light}
- éteins les lumières → ✅ turnOffDevice {light, plurial}
- éteins la lampe → ✅ turnOffDevice {light}
- coupe la lumière → ✅ turnOffDevice {light}
- coupe les lumières → ✅ turnOffDevice {light, plurial}
- éteins la lumière du salon → ✅ turnOffDevice {light, salon}
- éteins la lampe du salon → ✅ turnOffDevice {light, salon}
- éteins les lumières du salon → ✅ turnOffDevice {light, salon, plurial}
- éteins le plafonnier du salon → ✅ turnOffDevice {light, salon}
- éteins la lumière de la cuisine → ✅ turnOffDevice {light, cuisine}
- éteins les lumières de la cuisine → ✅ turnOffDevice {light, cuisine, plurial}
- éteins la lumière de la chambre → ✅ turnOffDevice {light, chambre}
- éteins la lumière de la chambre de Tom → ✅ turnOffDevice {light, "chambre de Tom"}
- éteins la lumière de la chambre de Zoé → ✅ turnOffDevice {light, "chambre de Zoé"}
- éteins la lumière du bureau → ✅ turnOffDevice {light, bureau}
- éteins la lampe du bureau → ✅ turnOffDevice {light, bureau}
- éteins la lumière de l'entrée → ✅ turnOffDevice {light, entrée}
- éteins la lumière du couloir → ✅ turnOffDevice {light, couloir}
- éteins la lumière de la salle de bain → ✅ turnOffDevice {light, "salle de bain"}
- éteins la lumière de la salle à manger → ✅ turnOffDevice {light, "salle à manger"}
- éteins la lumière de la buanderie → ✅ turnOffDevice {light, buanderie}
- éteins la lumière du garage → ✅ turnOffDevice {light, garage}
- éteins la lumière de la cave → ✅ turnOffDevice {light, cave}
- éteins la lumière de la terrasse → ✅ turnOffDevice {light, terrasse}
- éteins les lumières du jardin → ✅ turnOffDevice {light, jardin, plurial}
- éteins tout → ✅ turnOffDevice {plurial}
- éteins toutes les lumières → ✅ turnOffDevice {light, plurial}
- éteins toutes les lumières de la maison → ✅ turnOffDevice {light, predefinedRoom: house}
- éteins les lumières du haut → 🟡 turnOffDevice {floor: étage}
- éteins les lumières du bas → 🟡 turnOffDevice {floor: rdc}
- éteins-moi la lumière → ✅ turnOffDevice {light}
- coupe-moi la lumière du salon → ✅ turnOffDevice {light, salon}
- désactive la lumière de la cuisine → ✅ turnOffDevice {light, cuisine}
- peux-tu éteindre la lumière ? → ✅ turnOffDevice {light}
- éteins s'il te plaît → ✅ turnOffDevice {light}
- coupe tout, on sort → ✅ turnOffDevice {plurial}
- éteins la lumière, je sors → 🟡 turnOffDevice {light}
- éteins l'entrée → ✅ turnOffDevice {light, entrée}
- éteins la cuisine → ✅ turnOffDevice {light, cuisine}
- éteins le salon → ✅ turnOffDevice {light, salon}
- éteins la chambre → ✅ turnOffDevice {light, chambre}
- éteins le bureau → ✅ turnOffDevice {light, bureau}
- éteins le couloir → ✅ turnOffDevice {light, couloir}
- éteins la salle de bain → ✅ turnOffDevice {light, "salle de bain"}
- éteins les chambres → ✅ turnOffDevice {light, plurial}
- éteins les spots → ✅ turnOffDevice {light, plurial}
- éteins le bandeau led → ✅ turnOffDevice {light, text: "bandeau led"}
- éteins le néon → ✅ turnOffDevice {light, text: neon}
- éteins la guirlande → ✅ turnOffDevice {light, text: guirlande}
- éteins la lampe de chevet → ✅ turnOffDevice {light, text: "lampe de chevet"}
- éteins la lampe de lecture → ✅ turnOffDevice {light, text: "lampe de lecture"}
- éteins l'escalier → 🟡 turnOffDevice {light, escalier}
- éteins l'allée → 🟡 turnOffDevice {light, text: allée}
- éteins les lumières extérieures → ✅ turnOffDevice {light, text: extérieures, plurial}
- éteins tout sauf la chambre → 🟡 turnOffDevice {all-off, except: chambre}
- éteins tout sauf l'entrée → 🟡 turnOffDevice {all-off, except: entrée}
- éteins les lumières que tu as allumées → 🟡 turnOffDevice {undo: true}
- éteins la lumière de la cave, j'ai oublié → 🟡 turnOffDevice {light, cave}
- coupe la lumière du garage → ✅ turnOffDevice {light, garage}
- éteins la lampe de la table basse → ✅ turnOffDevice {light, text: "table basse"}
- éteins les appliques → 🟡 turnOffDevice {light, text: appliques}
- éteins les spots du plafond → ✅ turnOffDevice {light, plurial}
- éteins la lumière sous les meubles → 🟡 turnOffDevice {light, text: "sous les meubles"}
- éteins les lumières du rez-de-chaussée → 🟡 turnOffDevice {floor: rdc}
- éteins les lumières de l'étage → 🟡 turnOffDevice {floor: étage}
- éteins toutes les lumières du premier → 🟡 turnOffDevice {floor: étage}
- éteins le sapin → 🟡 turnOffDevice {light, text: sapin}
- éteins la vitrine → 🟡 turnOffDevice {light, text: vitrine}
- éteins les lumières du couloir → ✅ turnOffDevice {light, couloir, plurial}
- éteins la lumière des toilettes → ✅ turnOffDevice {light, toilettes}
- éteins la lumière du cellier → 🟡 turnOffDevice {light, cellier}
- éteins la lumière de la véranda → 🟡 turnOffDevice {light, veranda}
- éteins partout → 🟡 turnOffDevice {all: true}

### Intensité & pourcentage

- mets la luminosité à 50 → ✅ setBrightness {number: 50}
- mets la lumière à 50% → ✅ setBrightness {number: 50}
- règle la lumière à 30 → ✅ setBrightness {number: 30}
- passe la luminosité à 70 → ✅ setBrightness {number: 70}
- mets le salon à 20% → ✅ setBrightness {number: 20, room: salon}
- mets la lumière du salon à 50 → ✅ setBrightness {number: 50, light, salon}
- mets la lampe du bureau à 80 → ✅ setBrightness {number: 80, light, bureau}
- mets la chambre à 10 → ✅ setBrightness {number: 10, room: chambre}
- mets la cuisine au maximum → 🟡 setBrightness {number: 100, room: cuisine}
- mets le salon au minimum → 🟡 setBrightness {number: 5, room: salon}
- mets la lumière à fond → 🟡 setBrightness {number: 100}
- baisse la luminosité → ✅ brightnessDown
- baisse un peu la lumière → ✅ brightnessDown {nuance: slightly}
- baisse beaucoup la lumière → ✅ brightnessDown {nuance: strongly}
- réduis la luminosité → ✅ brightnessDown
- diminue la lumière → ✅ brightnessDown
- baisse la lumière du salon → ✅ brightnessDown {light, salon}
- baisse le luminaire → ✅ brightnessDown {light}
- augmente la luminosité → ✅ brightnessUp
- monte la luminosité → ✅ brightnessUp
- monte un peu la lumière → ✅ brightnessUp {nuance: slightly}
- augmente beaucoup → ✅ brightnessUp {nuance: strongly}
- remonte la lumière → ✅ brightnessUp
- augmente le luminaire → ✅ brightnessUp {light}
- monte la lumière de la cuisine → ✅ brightnessUp {light, cuisine}
- augmente la lumière du salon de 20% → 🟡 brightnessUp {number: 20, salon}
- baisse de 10% → 🟡 brightnessDown {number: 10}
- mets la lumière plus douce → 🟡 setBrightness {nuance: doux}
- mets la lumière plus forte → 🟡 setBrightness {nuance: fort}
- tamise les lumières → 🟡 setBrightness {nuance: tamise}
- tamise le salon → 🟡 setBrightness {salon, nuance: tamise}
- baisse tout à 30% → 🟡 setBrightness {number: 30, plurial}
- mets toutes les lumières à 50% → 🟡 setBrightness {number: 50, plurial}
- baisse les lumières de moitié → 🟡 setBrightness {relative: -50, plurial}
- mets la luminosité au plus bas → 🟡 setBrightness {number: 5}
- monte la luminosité au maximum → 🟡 setBrightness {number: 100}
- mets la lampe de chevet à 20 → ✅ setBrightness {number: 20, light, "lampe de chevet"}
- la lumière est trop forte, baisse → 🟡 brightnessDown
- la lumière est trop faible, monte → 🟡 brightnessUp
- règle la luminosité à mi-course → 🟡 setBrightness {number: 50}
- mets la lumière à 100 → ✅ setBrightness {number: 100}
- mets la lumière à 0 → ✅ setBrightness {number: 0}
- éteins à moitié → 🟡 setBrightness {number: 50}
- mets un peu plus de lumière → ✅ brightnessUp {nuance: slightly}
- baisse d'un cran → 🟡 brightnessDown {step: 1}
- monte d'un cran → 🟡 brightnessUp {step: 1}
- baisse de deux crans → 🟡 brightnessDown {step: 2}
- mets 30% dans la chambre → ✅ setBrightness {number: 30, chambre}
- mets 10% dans le couloir → ✅ setBrightness {number: 10, couloir}
- règle la lampe de bureau à 60 → ✅ setBrightness {number: 60, light, bureau}
- mets la lumière de la salle de bain à 100 → ✅ setBrightness {number: 100, "salle de bain"}
- baisse la lumière de l'entrée → ✅ brightnessDown {light, entrée}
- monte la lumière du couloir → ✅ brightnessUp {light, couloir}
- mets les lumières du salon à 40 → ✅ setBrightness {number: 40, salon, plurial}
- baisse les lumières du salon → ✅ brightnessDown {salon, plurial}
- mets l'ambiance à 20% → 🟡 setBrightness {number: 20, ambiance}
- mets la lumière à 50% dans toute la maison → 🟡 setBrightness {number: 50, predefinedRoom: house}
- mets tout à 80% → 🟡 setBrightness {number: 80, plurial}
- baisse toutes les lumières → ✅ brightnessDown {plurial}
- augmente toutes les lumières → ✅ brightnessUp {plurial}
- baisse la luminosité de 20% → 🟡 brightnessDown {number: 20}
- monte la luminosité de 30% → 🟡 brightnessUp {number: 30}

### Par nom d'appareil, bascule, statut, groupe

- allume la lampe de Tom → ✅ turnOnDevice {light, "chambre de Tom"}
- allume la lampe de Zoé → ✅ turnOnDevice {light, "chambre de Zoé"}
- éteins la lampe de Tom → ✅ turnOffDevice {light, "chambre de Tom"}
- éteins la lampe de Zoé → ✅ turnOffDevice {light, "chambre de Zoé"}
- allume la lampe du coin lecture → ✅ turnOnDevice {light, text: "coin lecture"}
- éteins la lampe du coin lecture → ✅ turnOffDevice {light, text: "coin lecture"}
- allume la lampe du canapé → ✅ turnOnDevice {light, text: canapé}
- allume la lampe de l'îlot → ✅ turnOnDevice {light, text: îlot}
- allume la lumière du plan de travail → 🟡 turnOnDevice {light, text: "plan de travail"}
- allume la hotte → 🟡 turnOnDevice {light, text: hotte}
- éteins la hotte → 🟡 turnOffDevice {light, text: hotte}
- allume la lumière du miroir → 🟡 turnOnDevice {light, text: miroir}
- allume le miroir de la salle de bain → 🟡 turnOnDevice {light, "salle de bain"}
- allume les néons de la cuisine → ✅ turnOnDevice {light, cuisine, plurial}
- allume le spot de l'entrée → ✅ turnOnDevice {light, entrée}
- bascule la lumière du salon → 🟡 toggleLight {salon}
- inverse l'état de la lampe → 🟡 toggleLight {light}
- mets la lumière du salon dans l'autre état → 🟡 toggleLight {salon}
- est-ce que la lumière du salon est allumée ? → ✅ deviceStateQuery {light, salon, state: allumée}
- la lumière de la cuisine est allumée ? → ✅ deviceStateQuery {light, cuisine, state: allumée}
- est-ce que les lumières sont éteintes ? → ✅ deviceStateQuery {light, plurial, state: éteintes}
- est-ce que la lampe du bureau est allumée ? → ✅ deviceStateQuery {light, bureau, state: allumée}
- la lumière est allumée dans la chambre ? → ✅ deviceStateQuery {light, chambre, state: allumée}
- est-ce que j'ai laissé la lumière allumée ? → 🟡 check {lights-on}
- quelle lumière est allumée ? → 🟡 check {lights-on}
- quelles lumières sont encore allumées ? → 🟡 check {lights-on}
- dis-moi quelles lumières sont allumées → 🟡 check {lights-on}
- est-ce que tout est éteint en bas ? → 🟡 check {floor: rdc}
- c'est allumé au garage ? → ✅ deviceStateQuery {light, garage, state: allumée}
- la cave est éteinte ? → ✅ deviceStateQuery {light, cave, state: éteinte}
- allume toutes les lumières du rez-de-chaussée → 🟡 turnOnDevice {light, floor: rdc}
- éteins toutes les lumières de l'étage → 🟡 turnOffDevice {light, floor: étage}
- allume toutes les lumières de la maison → ✅ turnOnDevice {light, predefinedRoom: house}
- éteins toutes les lumières de la maison → ✅ turnOffDevice {light, predefinedRoom: house}
- allume tout le salon → 🟡 turnOnDevice {light, salon}
- éteins tout dans la cuisine → 🟡 turnOffDevice {room: cuisine}
- éteins tout dans la chambre → 🟡 turnOffDevice {room: chambre}
- éteins toutes les chambres → ✅ turnOffDevice {light, plurial}
- allume les lampes du salon → ✅ turnOnDevice {light, salon, plurial}
- éteins les lampes du salon → ✅ turnOffDevice {light, salon, plurial}
- allume toutes les lampes → ✅ turnOnDevice {light, plurial}
- éteins toutes les lampes → ✅ turnOffDevice {light, plurial}
- allume le premier étage → 🟡 turnOnDevice {floor: étage}
- éteins le rez-de-chaussée → 🟡 turnOffDevice {floor: rdc}
- allume la maison → 🟡 turnOnDevice {light, predefinedRoom: house}
- éteins la maison → 🟡 turnOffDevice {light, predefinedRoom: house}
- allume les pièces de vie → 🟡 turnOnDevice {light, text: "pièces de vie"}
- éteins les pièces de vie → 🟡 turnOffDevice {light, text: "pièces de vie"}
- allume tout sauf les chambres → 🟡 turnOnDevice {all-on, except: chambres}
- éteins tout sauf la cuisine → 🟡 turnOffDevice {all-off, except: cuisine}
- allume la lumière, j'ai les mains pleines → 🟡 turnOnDevice {light}
- allume tout, on arrive → 🟡 turnOnDevice {light, plurial}
- éteins tout, on part → ✅ turnOffDevice {plurial}
- mets toutes les lumières en route → 🟡 turnOnDevice {light, plurial}
- coupe toutes les lampes → ✅ turnOffDevice {light, plurial}
- allume la lumière du palier → 🟡 turnOnDevice {light, palier}
- éteins la lumière du palier → 🟡 turnOffDevice {light, palier}
- allume la lumière du grenier → 🟡 turnOnDevice {light, grenier}
- allume la lumière de l'atelier → 🟡 turnOnDevice {light, atelier}
- éteins l'atelier → 🟡 turnOffDevice {light, atelier}

## 9. Volets, stores, rideaux

> Matrice : verbes (ouvre/remonte/relève · ferme/descends/abaisse) × synonymes (volet,
> store, store banne, rideau, velux) × pièces × positions (moitié, %). Cible ≈ 200.

### Ouvrir / monter

- ouvre les volets → ✅ openDevice {deviceType: shutter, plurial}
- ouvre le volet → ✅ openDevice {shutter}
- ouvre les volets du salon → ✅ openDevice {shutter, salon}
- ouvre le volet du salon → ✅ openDevice {shutter, salon}
- ouvre le volet de la chambre → ✅ openDevice {shutter, chambre}
- ouvre les volets de la chambre → ✅ openDevice {shutter, chambre}
- ouvre le volet du bureau → ✅ openDevice {shutter, bureau}
- ouvre les volets de la cuisine → ✅ openDevice {shutter, cuisine}
- ouvre le volet de la salle à manger → ✅ openDevice {shutter, "salle à manger"}
- ouvre le volet de la chambre de Tom → ✅ openDevice {shutter, "chambre de Tom"}
- ouvre le volet de la chambre de Zoé → ✅ openDevice {shutter, "chambre de Zoé"}
- ouvre tous les volets → ✅ openDevice {shutter, plurial}
- ouvre les volets de la maison → ✅ openDevice {shutter, predefinedRoom: house}
- remonte les volets → ✅ openDevice {shutter, plurial}
- remonte le volet du salon → ✅ openDevice {shutter, salon}
- remonte les stores → ✅ openDevice {shutter, plurial}
- remonte le store du bureau → ✅ openDevice {shutter, bureau}
- relève le volet → ✅ openDevice {shutter}
- relève les volets → ✅ openDevice {shutter, plurial}
- lève le volet de la cuisine → 🟡 openDevice {shutter, cuisine}
- lève les stores → 🟡 openDevice {shutter, plurial}
- ouvre le store banne → 🟡 openDevice {shutter, text: "store banne"}
- déploie le store → 🟡 openDevice {shutter}
- ouvre les rideaux → 🟡 openDevice {shutter, text: rideaux}
- ouvre les rideaux du salon → 🟡 openDevice {shutter, salon, text: rideaux}
- tire les rideaux → 🟡 openDevice {shutter, text: rideaux}
- ouvre un peu les volets → 🟡 openDevice {shutter, nuance: slightly}
- entrouvre les volets → 🟡 openDevice {shutter, nuance: slightly}
- ouvre le volet à moitié → 🟡 setPosition {shutter, 50}
- ouvre les volets à 50% → 🟡 setPosition {shutter, 50, plurial}
- ouvre le volet au tiers → 🟡 setPosition {shutter, 33}
- monte le volet à 70% → 🟡 setPosition {shutter, 70}
- ouvre les volets, il fait beau → 🟡 openDevice {shutter, plurial}
- ouvre les volets, on n'y voit rien → 🟡 openDevice {shutter, plurial}
- ouvre le volet de la chambre, je me lève → 🟡 openDevice {shutter, chambre}
- ouvre les volets du salon pour le soleil → 🟡 openDevice {shutter, salon}
- ouvre les volets côté jardin → 🟡 openDevice {shutter, text: jardin}
- ouvre les volets côté rue → 🟡 openDevice {shutter, text: rue}
- ouvre le velux → 🟡 openDevice {shutter, text: velux}
- ouvre les velux → 🟡 openDevice {shutter, text: velux, plurial}
- ouvre la fenêtre → ⚪ fenetre
- ouvre les fenêtres → ⚪ fenetre
- ouvre la baie vitrée → ⚪ fenetre
- ouvre les volets du haut → 🟡 openDevice {shutter, floor: étage}
- ouvre les volets du bas → 🟡 openDevice {shutter, floor: rdc}
- remonte tous les volets → ✅ openDevice {shutter, plurial}
- remonte le store de la terrasse → 🟡 openDevice {shutter, terrasse}
- ouvre le volet de la buanderie → ✅ openDevice {shutter, buanderie}
- ouvre les volets du bureau et du salon → 🟡 openDevice {shutter, rooms: [bureau, salon]}
- ouvre le volet, j'ai besoin de lumière → 🟡 openDevice {shutter}
- ouvre en grand les volets → 🟡 openDevice {shutter, full: true}
- déroule le store banne de la terrasse → 🟡 openDevice {shutter, terrasse}

### Fermer / descendre

- ferme les volets → ✅ closeDevice {shutter, plurial}
- ferme le volet → ✅ closeDevice {shutter}
- ferme les volets du salon → ✅ closeDevice {shutter, salon}
- ferme le volet du salon → ✅ closeDevice {shutter, salon}
- ferme le volet de la chambre → ✅ closeDevice {shutter, chambre}
- ferme les volets de la chambre → ✅ closeDevice {shutter, chambre}
- ferme le volet du bureau → ✅ closeDevice {shutter, bureau}
- ferme les volets de la cuisine → ✅ closeDevice {shutter, cuisine}
- ferme le volet de la salle à manger → ✅ closeDevice {shutter, "salle à manger"}
- ferme le volet de la chambre de Tom → ✅ closeDevice {shutter, "chambre de Tom"}
- ferme le volet de la chambre de Zoé → ✅ closeDevice {shutter, "chambre de Zoé"}
- ferme tous les volets → ✅ closeDevice {shutter, plurial}
- ferme les volets de la maison → ✅ closeDevice {shutter, predefinedRoom: house}
- descends les volets → ✅ closeDevice {shutter, plurial}
- descends le volet du salon → ✅ closeDevice {shutter, salon}
- descends les stores → ✅ closeDevice {shutter, plurial}
- descends le store du bureau → ✅ closeDevice {shutter, bureau}
- abaisse le volet → ✅ closeDevice {shutter}
- abaisse les volets → ✅ closeDevice {shutter, plurial}
- baisse le volet de la cuisine → ✅ closeDevice {shutter, cuisine}
- baisse les stores → ✅ closeDevice {shutter, plurial}
- ferme le store banne → 🟡 closeDevice {shutter, "store banne"}
- replie le store → 🟡 closeDevice {shutter}
- ferme les rideaux → 🟡 closeDevice {shutter, text: rideaux}
- ferme les rideaux du salon → 🟡 closeDevice {shutter, salon, text: rideaux}
- tire les rideaux → 🟡 closeDevice {shutter, text: rideaux}
- ferme le volet à moitié → 🟡 setPosition {shutter, 50}
- ferme les volets à 30% → 🟡 setPosition {shutter, 30, plurial}
- descends le volet au tiers → 🟡 setPosition {shutter, 33}
- ferme les volets, on regarde un film → ✅ closeDevice {shutter, plurial}
- ferme les volets, il fait trop chaud → 🟡 closeDevice {shutter, plurial}
- ferme les volets pour la nuit → ✅ closeDevice {shutter, plurial}
- ferme les volets de la chambre, on dort → 🟡 closeDevice {shutter, chambre}
- ferme les volets côté rue → 🟡 closeDevice {shutter, text: rue}
- ferme les volets côté jardin → 🟡 closeDevice {shutter, text: jardin}
- ferme le velux → 🟡 closeDevice {shutter, text: velux}
- ferme les velux → 🟡 closeDevice {shutter, text: velux, plurial}
- ferme la fenêtre → ⚪ fenetre
- ferme les fenêtres → ⚪ fenetre
- ferme la baie vitrée → ⚪ fenetre
- ferme les volets du haut → 🟡 closeDevice {shutter, floor: étage}
- ferme les volets du bas → 🟡 closeDevice {shutter, floor: rdc}
- descends tous les volets → ✅ closeDevice {shutter, plurial}
- ferme le volet de la buanderie → ✅ closeDevice {shutter, buanderie}
- ferme les volets du bureau et du salon → 🟡 closeDevice {shutter, rooms: [bureau, salon]}
- ferme en grand les volets → 🟡 closeDevice {shutter, full: true}
- replie le store banne de la terrasse → 🟡 closeDevice {shutter, terrasse}
- ferme tout, il y a du soleil → 🟡 closeDevice {shutter, plurial}
- ferme les volets, ça éblouit → 🟡 closeDevice {shutter, plurial}

### Position (moitié, pourcentage)

- mets le volet à 50% → 🟡 setPosition {shutter, 50}
- mets les volets à 50% → 🟡 setPosition {shutter, 50, plurial}
- règle le volet à 30 → 🟡 setPosition {shutter, 30}
- mets le volet du salon à 70% → 🟡 setPosition {shutter, salon, 70}
- mets le store du bureau à 25% → 🟡 setPosition {shutter, bureau, 25}
- positionne le volet à moitié → 🟡 setPosition {shutter, 50}
- mets le volet à un quart → 🟡 setPosition {shutter, 25}
- mets le volet aux trois quarts → 🟡 setPosition {shutter, 75}
- mets le volet au tiers → 🟡 setPosition {shutter, 33}
- ouvre le volet à 20% → 🟡 setPosition {shutter, 20}
- mets le volet à 10% → 🟡 setPosition {shutter, 10}
- mets le volet à 90% → 🟡 setPosition {shutter, 90}
- mets les volets à 40% → 🟡 setPosition {shutter, 40, plurial}
- mets tous les volets à moitié → 🟡 setPosition {shutter, 50, plurial}
- laisse le volet entrouvert → 🟡 setPosition {shutter, 20}
- entrouvre le volet de la chambre → 🟡 setPosition {shutter, chambre, 20}
- laisse passer un peu de lumière → 🟡 setPosition {shutter, 20}
- mets le volet entre-ouvert → 🟡 setPosition {shutter, 50}
- ouvre le volet juste un peu → 🟡 setPosition {shutter, 15}
- ferme le volet presque complètement → 🟡 setPosition {shutter, 90}
- mets le volet en position haute → 🟡 setPosition {shutter, 100}
- mets le volet en position basse → 🟡 setPosition {shutter, 0}
- remonte le volet de 20% → 🟡 setPosition {shutter, relative: +20}
- descends le volet de 30% → 🟡 setPosition {shutter, relative: -30}
- ouvre le volet de 10% → 🟡 setPosition {shutter, relative: +10}
- ferme un peu les volets → 🟡 setPosition {shutter, nuance: slightly}
- ouvre un peu plus → 🟡 setPosition {shutter, nuance: slightly}
- mets les volets du salon à 60% → 🟡 setPosition {shutter, salon, 60, plurial}
- mets le store à 80% → 🟡 setPosition {shutter, 80}
- positionne les volets à 50% partout → 🟡 setPosition {shutter, 50, predefinedRoom: house}
- mets le velux à 30% → 🟡 setPosition {shutter, velux, 30}
- ajuste le volet à mi-hauteur → 🟡 setPosition {shutter, 50}
- mets le store banne à 50% → 🟡 setPosition {shutter, "store banne", 50}
- ouvre le store banne à 70% → 🟡 setPosition {shutter, "store banne", 70}
- baisse le volet de moitié → 🟡 setPosition {shutter, relative: -50}
- remonte le volet de moitié → 🟡 setPosition {shutter, relative: +50}
- mets tous les volets à 30% → 🟡 setPosition {shutter, 30, plurial}
- mets tous les volets à 70% → 🟡 setPosition {shutter, 70, plurial}

### État, par nom, arrêt

- est-ce que le volet du salon est ouvert ? → ✅ deviceStateQuery {shutter, salon, state: ouvert}
- le volet est fermé ? → ✅ deviceStateQuery {shutter, state: fermé}
- est-ce que les volets sont ouverts ? → ✅ deviceStateQuery {shutter, plurial, state: ouverts}
- est-ce que les volets sont fermés ? → ✅ deviceStateQuery {shutter, plurial, state: fermés}
- le volet de la chambre est ouvert ? → ✅ deviceStateQuery {shutter, chambre, state: ouvert}
- le store du bureau est descendu ? → ✅ deviceStateQuery {shutter, bureau, state: fermé}
- les volets sont ouverts ou fermés ? → 🟡 deviceStateQuery {shutter, plurial}
- où en est le volet du salon ? → 🟡 deviceStateQuery {shutter, salon}
- le volet est à combien ? → 🟡 deviceStateQuery {shutter, level: true}
- à quel pourcentage est le volet ? → 🟡 deviceStateQuery {shutter, level: true}
- le volet du salon est à 50% ? → 🟡 deviceStateQuery {shutter, salon, level: 50}
- est-ce que j'ai fermé les volets ? → 🟡 check {shutters-closed}
- tous les volets sont fermés ? → 🟡 check {shutters-closed}
- il reste un volet ouvert ? → 🟡 check {shutters-open}
- ouvre le Volet salon → ✅ openDevice {shutter, salon}
- ferme le Volet salon → ✅ closeDevice {shutter, salon}
- ouvre le Volet chambre → ✅ openDevice {shutter, chambre}
- ferme le Store bureau → ✅ closeDevice {shutter, bureau}
- remonte le volet roulant → 🟡 openDevice {shutter, text: "volet roulant"}
- descends le volet roulant → 🟡 closeDevice {shutter, text: "volet roulant"}
- ouvre le volet électrique → 🟡 openDevice {shutter}
- le volet est bloqué → 🟡 deviceIssue {shutter}
- le volet ne répond pas → 🟡 deviceIssue {shutter}
- arrête le volet → 🟡 stopDevice {shutter}
- stop le volet → 🟡 stopDevice {shutter}
- stoppe les volets → 🟡 stopDevice {shutter}
- arrête le store en cours → 🟡 stopDevice {shutter}
- ouvre le volet du séjour → 🟡 openDevice {shutter, "séjour"}
- ouvre le volet de la véranda → 🟡 openDevice {shutter, veranda}
- ferme le volet du cellier → 🟡 closeDevice {shutter, cellier}
- ouvre le volet de la cave → 🟡 openDevice {shutter, cave}
- ouvre les volets de la terrasse → 🟡 openDevice {shutter, terrasse, plurial}
- ferme le store de la véranda → 🟡 closeDevice {shutter, veranda}

## 10. Chauffage, clim, thermostat, humidité

> Matrice : consigne × pièce × montée/descente × mode (chaud/froid/éco/auto) ×
> appareils (clim, radiateur, poêle, VMC, ventilateur). Cible ≈ 260.

### Consigne de température

- mets le chauffage à 21 → ✅ setTemperature {number: 21, deviceType: thermostat}
- mets la clim à 22 → ✅ setTemperature {22, text: clim}
- règle la température à 20 → ✅ setTemperature {20}
- chauffe à 23 → ✅ setTemperature {23}
- mets la température à 19 → ✅ setTemperature {19}
- passe la clim à 24 → ✅ setTemperature {24, text: clim}
- mets le thermostat à 20 → ✅ setTemperature {20, thermostat}
- mets la maison à 21 → ✅ setTemperature {21, predefinedRoom: house}
- mets le salon à 22 → ✅ setTemperature {22, salon}
- mets la chambre à 18 → ✅ setTemperature {18, chambre}
- mets la cuisine à 20 → ✅ setTemperature {20, cuisine}
- mets le bureau à 21 → ✅ setTemperature {21, bureau}
- mets la salle de bain à 23 → ✅ setTemperature {23, "salle de bain"}
- mets la salle à manger à 20 → ✅ setTemperature {20, "salle à manger"}
- mets la chambre de Tom à 19 → ✅ setTemperature {19, "chambre de Tom"}
- mets la chambre de Zoé à 20 → ✅ setTemperature {20, "chambre de Zoé"}
- mets le radiateur de la chambre à 19 → ✅ setTemperature {19, chambre, text: radiateur}
- mets le radiateur du salon à 21 → ✅ setTemperature {21, salon, text: radiateur}
- chauffe le salon à 22 → ✅ setTemperature {22, salon}
- chauffe la maison à 21 → ✅ setTemperature {21, predefinedRoom: house}
- mets 21 degrés → ✅ setTemperature {number: 21}
- mets 20 degrés partout → ✅ setTemperature {20, plurial}
- règle à 20,5 → ✅ setTemperature {20.5}
- mets la consigne à 20 → 🟡 setTemperature {20}
- passe la consigne à 21 → 🟡 setTemperature {21}
- mets le chauffage à 21 dans le salon → ✅ setTemperature {21, salon}
- mets 22 dans le bureau → ✅ setTemperature {22, bureau}
- mets le chauffage à 15 → ✅ setTemperature {15}
- mets la clim à 25 → ✅ setTemperature {25, text: clim}
- mets la clim à 18 → ✅ setTemperature {18, text: clim}
- chauffe à 30 → ✅ setTemperature {30}
- mets la température au maximum → 🟡 setTemperature {max: true}
- mets la température au minimum → 🟡 setTemperature {min: true}
- mets 16 partout, on n'est pas là → 🟡 setTemperature {16, predefinedRoom: house}
- mets 17 dans les chambres → 🟡 setTemperature {17, text: chambres}
- mets 21 dans les pièces de vie → 🟡 setTemperature {21, text: "pièces de vie"}
- règle le thermostat sur 20 → ✅ setTemperature {20, thermostat}
- mets le chauffage à 20 et demi → ✅ setTemperature {20.5}
- chauffe un peu plus → 🟡 temperatureUp
- mets 24, j'ai froid → 🟡 setTemperature {24}
- mets 19, il fait trop chaud → 🟡 setTemperature {19}

### Monter, baisser, marche/arrêt, modes

- monte le chauffage → 🟡 temperatureUp
- monte le chauffage d'un degré → 🟡 temperatureUp {number: 1}
- monte de deux degrés → 🟡 temperatureUp {number: 2}
- augmente la température → 🟡 temperatureUp
- baisse le chauffage → 🟡 temperatureDown
- baisse d'un degré → 🟡 temperatureDown {number: 1}
- baisse de deux degrés → 🟡 temperatureDown {number: 2}
- diminue la température → 🟡 temperatureDown
- monte la clim → 🟡 temperatureUp {text: clim}
- baisse la clim → 🟡 temperatureDown {text: clim}
- monte le radiateur de la chambre → 🟡 temperatureUp {chambre}
- baisse le radiateur du salon → 🟡 temperatureDown {salon}
- monte d'un cran → 🟡 temperatureUp {step: 1}
- baisse d'un cran → 🟡 temperatureDown {step: 1}
- il fait froid, monte → 🟡 temperatureUp
- il fait chaud, baisse → 🟡 temperatureDown
- monte le chauffage de la maison → 🟡 temperatureUp {predefinedRoom: house}
- baisse le chauffage de la maison → 🟡 temperatureDown {predefinedRoom: house}
- augmente de 2 degrés dans le salon → 🟡 temperatureUp {number: 2, salon}
- baisse de 3 degrés dans la chambre → 🟡 temperatureDown {number: 3, chambre}
- remonte le chauffage → 🟡 temperatureUp
- redescends la température → 🟡 temperatureDown
- monte le thermostat → 🟡 temperatureUp {thermostat}
- baisse le thermostat → 🟡 temperatureDown {thermostat}
- mets le chauffage en marche → ✅ turnOnDevice {thermostat}
- allume le chauffage → ✅ turnOnDevice {thermostat}
- éteins le chauffage → ✅ turnOffDevice {thermostat}
- coupe le chauffage → ✅ turnOffDevice {thermostat}
- allume le radiateur → ✅ turnOnDevice {thermostat, text: radiateur}
- éteins le radiateur de la chambre → ✅ turnOffDevice {thermostat, chambre}
- allume la clim → ✅ turnOnDevice {thermostat, text: clim}
- éteins la clim → ✅ turnOffDevice {thermostat, text: clim}
- coupe la clim → ✅ turnOffDevice {thermostat, text: clim}
- allume le chauffage de la salle de bain → ✅ turnOnDevice {thermostat, "salle de bain"}
- éteins le chauffage du bureau → ✅ turnOffDevice {thermostat, bureau}
- allume tous les radiateurs → ✅ turnOnDevice {thermostat, plurial}
- éteins tous les radiateurs → ✅ turnOffDevice {thermostat, plurial}
- allume le chauffage du salon → ✅ turnOnDevice {thermostat, salon}
- mets le chauffage en mode éco → 🟡 setPreset {eco}
- passe le radiateur en éco → 🟡 setPreset {eco}
- mets le chauffage en confort → 🟡 setPreset {confort}
- mets le chauffage en hors gel → 🟡 setPreset {hors-gel}
- mets le chauffage en auto → 🟡 setHvacMode {auto}
- mets la clim en froid → 🟡 setHvacMode {cool}
- mets la clim en chaud → 🟡 setHvacMode {heat}
- mets la clim en déshumidification → 🟡 setHvacMode {dry}
- mets la clim en ventilation → 🟡 setHvacMode {fan_only}
- mets le chauffage en mode nuit → 🟡 setPreset {nuit}
- mets le chauffage en mode absence → 🟡 setPreset {absence}
- passe en mode chauffage → 🟡 setHvacMode {heat}
- passe en mode clim → 🟡 setHvacMode {cool}
- mets la climatisation en auto → 🟡 setHvacMode {auto}
- mets la clim en oscillant → 🟡 setSwing {on}
- arrête l'oscillation de la clim → 🟡 setSwing {off}
- mets la ventilation de la clim en fort → 🟡 setFanMode {high}
- mets la clim en silencieux → 🟡 setFanMode {quiet}
- mets la clim en mode nuit → 🟡 setHvacMode {sleep}
- mets le radiateur en mode boost → 🟡 setPreset {boost}
- mets le chauffage en mode week-end → 🟡 setPreset {weekend}
- repasse le chauffage en auto → 🟡 setHvacMode {auto}
- mets la clim en mode économie → 🟡 setHvacMode {eco}
- passe la clim en déshumidification → 🟡 setHvacMode {dry}
- mets le poêle en mode confort → 🟡 setPreset {confort}
- mets la pompe à chaleur en chaud → 🟡 setHvacMode {heat}
- mets la chambre à 18 et le salon à 21 → 🟡 setTemperature {rooms: {chambre: 18, salon: 21}}
- monte tout d'un degré → 🟡 temperatureUp {plurial, number: 1}
- baisse tout de deux degrés → 🟡 temperatureDown {plurial, number: 2}
- mets le chauffage à 20 le jour et 17 la nuit → 🟡 setSchedule {jour: 20, nuit: 17}
- programme le chauffage : 19 le jour, 16 la nuit → 🟡 setSchedule
- mets le chauffage en mode jour → 🟡 setPreset {jour}
- passe en mode nuit → 🟡 setPreset {nuit}
- mets la maison en mode confort → 🟡 setPreset {confort}
- mets la maison en mode éco → 🟡 setPreset {eco}
- mets la clim en auto et 22 → 🟡 setHvacMode {auto}
- mets la clim à 22 en froid → 🟡 setHvacMode {cool, temperature: 22}
- mets le ventilateur du plafond → 🟡 turnOnDevice {fan, text: "ventilateur de plafond"}
- éteins le ventilateur de plafond → 🟡 turnOffDevice {fan, text: "ventilateur de plafond"}
- oriente la clim vers le haut → 🟡 setSwing {high}
- mets la clim en position basse → 🟡 setSwing {low}
- coupe la ventilation → 🟡 turnOffDevice {fan}
- mets la ventilation en vitesse 3 → 🟡 setFanMode {3}
- augmente la vitesse de la clim → 🟡 fanUp {text: clim}
- baisse la vitesse de la clim → 🟡 fanDown {text: clim}
- mets la clim au minimum → 🟡 setFanMode {quiet}
- mets la clim au maximum → 🟡 setFanMode {turbo}

### Humidité, purificateur, appoint, ventilation

- mets le déshumidificateur en route → 🟡 turnOnDevice {humidifier}
- éteins le déshumidificateur → 🟡 turnOffDevice {humidifier}
- mets l'humidificateur en marche → 🟡 turnOnDevice {humidifier}
- éteins l'humidificateur → 🟡 turnOffDevice {humidifier}
- règle l'humidité à 50% → 🟡 setHumidity {50}
- mets l'humidité à 40 → 🟡 setHumidity {40}
- mets l'humidité à 60 → 🟡 setHumidity {60}
- il fait trop sec, mets l'humidificateur → 🟡 turnOnDevice {humidifier}
- il fait trop humide, mets le déshumidificateur → 🟡 turnOnDevice {humidifier}
- allume le purificateur d'air → 🟡 turnOnDevice {fan, text: "purificateur"}
- éteins le purificateur → 🟡 turnOffDevice {fan, text: "purificateur"}
- mets le purificateur en auto → 🟡 setFanMode {auto}
- mets le purificateur en silencieux → 🟡 setFanMode {quiet}
- mets le purificateur en turbo → 🟡 setFanMode {turbo}
- allume le chauffage d'appoint → 🟡 turnOnDevice {thermostat, text: "chauffage d'appoint"}
- éteins le chauffage d'appoint → 🟡 turnOffDevice {thermostat, text: "chauffage d'appoint"}
- allume le poêle → 🟡 turnOnDevice {thermostat, text: poêle}
- éteins le poêle → 🟡 turnOffDevice {thermostat, text: poêle}
- mets le poêle à 20 → 🟡 setTemperature {20, text: poêle}
- allume la cheminée → 🟡 turnOnDevice {text: cheminée}
- éteins la cheminée → 🟡 turnOffDevice {text: cheminée}
- allume le sèche-serviette → ✅ turnOnDevice {switch, "salle de bain"}
- éteins le sèche-serviette → ✅ turnOffDevice {switch, "salle de bain"}
- mets le sèche-serviette une heure → 🟡 turnOnDevice {switch, "salle de bain", duration: 1h}
- allume le plancher chauffant → 🟡 turnOnDevice {thermostat, text: "plancher chauffant"}
- mets le plancher chauffant à 22 → 🟡 setTemperature {22, "plancher chauffant"}
- éteins le plancher chauffant → 🟡 turnOffDevice {thermostat, text: "plancher chauffant"}
- mets la VMC en marche → 🟡 turnOnDevice {fan, text: VMC}
- arrête la VMC → 🟡 turnOffDevice {fan, text: VMC}
- mets la VMC en vitesse rapide → 🟡 setFanMode {high}
- mets la VMC en vitesse lente → 🟡 setFanMode {low}
- allume le ventilateur → ✅ turnOnDevice {thermostat, text: ventilateur}
- éteins le ventilateur → ✅ turnOffDevice {thermostat, text: ventilateur}
- mets le ventilateur en oscillant → 🟡 setFanMode {oscillate}
- mets le ventilateur en vitesse 2 → 🟡 setFanMode {2}
- augmente la vitesse du ventilateur → 🟡 fanUp
- baisse la vitesse du ventilateur → 🟡 fanDown
- allume la climatisation portative → 🟡 turnOnDevice {thermostat, text: "clim portative"}
- éteins la clim portative → 🟡 turnOffDevice {thermostat, text: "clim portative"}
- allume le radiateur d'appoint de la buanderie → 🟡 turnOnDevice {thermostat, buanderie}
- mets l'air conditionné → 🟡 turnOnDevice {thermostat, text: "air conditionné"}
- coupe l'air conditionné → 🟡 turnOffDevice {thermostat, text: "air conditionné"}
- allume la ventilation de la cuisine → 🟡 turnOnDevice {fan, cuisine}
- éteins la hotte aspirante → 🟡 turnOffDevice {fan, text: hotte}
- allume la hotte → 🟡 turnOnDevice {fan, text: hotte}
- mets la hotte en vitesse 2 → 🟡 setFanMode {2, text: hotte}
- allume l'extracteur de la salle de bain → 🟡 turnOnDevice {fan, "salle de bain"}
- mets le déshumidificateur de la cave → 🟡 turnOnDevice {humidifier, cave}
- contrôle l'humidité de la cave → 🟡 deviceStateQuery {humidity, cave}
- la cave est trop humide → 🟡 turnOnDevice {humidifier, cave}
- aère la maison → 🟡 vent {open: true}
- ouvre les fenêtres pour aérer → ⚪ fenetre
- ferme les fenêtres, il fait froid → ⚪ fenetre
- fais un courant d'air → ⚪ fenetre
- mets le radiateur de la salle de bain en route le matin → 🟡 schedule {radiateur, matin}
- allume le chauffage 30 minutes avant le réveil → 🟡 schedule {chauffage, avant-réveil}
- éteins le chauffage la nuit → 🟡 setPreset {nuit}
- mets le chauffage en pause → 🟡 turnOffDevice {thermostat}
- mets le radiateur en pause → 🟡 turnOffDevice {thermostat, text: radiateur}
- mets la clim en pause → 🟡 turnOffDevice {thermostat, text: clim}
- remets le chauffage → 🟡 turnOnDevice {thermostat}
- mets le poêle en veille → 🟡 setPreset {veille}
- éteins la cheminée, on a trop chaud → 🟡 turnOffDevice {text: cheminée}
- allume la cheminée, il fait froid → 🟡 turnOnDevice {text: cheminée}
- allume la chaudière → 🟡 turnOnDevice {text: chaudière}
- éteins la chaudière → 🟡 turnOffDevice {text: chaudière}
- mets la chaudière en été → 🟡 setPreset {ete}
- mets la chaudière en hiver → 🟡 setPreset {hiver}
- contrôle le thermostat → 🟡 deviceStateQuery {thermostat}
- vérifie que le chauffage est éteint → 🟡 check {chauffage-off}
- est-ce que le poêle tourne ? → 🟡 deviceStateQuery {text: poêle}
- mets l'humidité à 55 dans la chambre → 🟡 setHumidity {55, chambre}
- mets l'humidificateur de Zoé → 🟡 turnOnDevice {humidifier, "chambre de Zoé"}
- allume le chauffage de la chambre de Tom → 🟡 turnOnDevice {thermostat, "chambre de Tom"}
- il fait froid dans la salle de bain → 🟡 temperatureUp {"salle de bain"}
- la salle de bain est humide → 🟡 turnOnDevice {humidifier, "salle de bain"}
- programme le sèche-serviette de 7h à 9h → 🟡 schedule {sèche-serviette, "7-9h"}
- éteins le sèche-serviette, il est sec → ✅ turnOffDevice {switch, "salle de bain"}

### État, questions, alertes

- il fait combien dans le salon ? → ✅ deviceStateQuery {text: salon}
- quelle température dans le salon ? → ✅ deviceStateQuery {text: salon}
- il fait combien à la maison ? → ✅ deviceStateQuery {predefinedRoom: house}
- quelle est la température de la chambre ? → ✅ deviceStateQuery {chambre}
- quelle température dans la cuisine ? → ✅ deviceStateQuery {cuisine}
- il fait combien dans la chambre de Tom ? → ✅ deviceStateQuery {"chambre de Tom"}
- quel taux d'humidité dans la salle de bain ? → 🟡 deviceStateQuery {humidity, "salle de bain"}
- il y a combien d'humidité ? → 🟡 deviceStateQuery {humidity}
- quelle est la température du salon ? → ✅ deviceStateQuery {salon}
- la température de la maison est à combien ? → ✅ deviceStateQuery {predefinedRoom: house}
- est-ce que le chauffage est allumé ? → ✅ deviceStateQuery {thermostat, state: allumé}
- est-ce que la clim est en marche ? → ✅ deviceStateQuery {text: clim, state: "en marche"}
- est-ce que le chauffage est éteint ? → ✅ deviceStateQuery {thermostat, state: éteint}
- la chambre est à quelle température ? → ✅ deviceStateQuery {chambre}
- le radiateur est allumé ? → ✅ deviceStateQuery {text: radiateur, state: allumé}
- la clim est sur quoi ? → 🟡 deviceStateQuery {text: clim, mode: true}
- c'est réglé à combien dans le salon ? → 🟡 deviceStateQuery {salon, setpoint: true}
- quelle est la consigne du chauffage ? → 🟡 deviceStateQuery {thermostat, setpoint: true}
- il fait trop chaud, tu peux baisser ? → 🟡 temperatureDown
- il fait froid dans la chambre → 🟡 temperatureUp {chambre}
- il y a de la condensation, c'est trop humide → 🟡 setHumidity {down: true}
- l'air est sec → 🟡 setHumidity {up: true}
- la qualité de l'air est bonne ? → ⚪ airQuality
- il y a combien de CO2 ? → ⚪ airQuality {co2: true}
- est-ce que le poêle est allumé ? → 🟡 deviceStateQuery {text: poêle, state: allumé}
- le plancher chauffant est en marche ? → 🟡 deviceStateQuery {text: "plancher chauffant", state: "en marche"}
- il fait quelle température à l'extérieur ? → ✅ askWeather
- il gèle dehors ? → ✅ askWeather
- il fait combien dehors ce soir ? → ✅ askWeather
- quelle est la température extérieure ? → ✅ askWeather
- il fait bon dans le salon ? → 🟡 deviceStateQuery {salon}
- la maison est bien chauffée ? → 🟡 check {chauffage}
- il fait combien à l'étage ? → 🟡 deviceStateQuery {floor: étage}
- il fait combien en bas ? → 🟡 deviceStateQuery {floor: rdc}
- l'humidité est à combien ? → 🟡 deviceStateQuery {humidity}
- l'humidité est trop basse → 🟡 setHumidity {up: true}
- l'humidité est trop haute → 🟡 setHumidity {down: true}
- quelle est la température de l'eau chaude ? → ⚪ waterTemp
- le thermostat affiche quoi ? → 🟡 deviceStateQuery {thermostat}
- la clim est réglée à combien ? → 🟡 deviceStateQuery {text: clim, setpoint: true}
- c'est à 21 dans la chambre ? → 🟡 deviceStateQuery {chambre, setpoint: 21}
- il fait 22 dans le bureau ? → 🟡 deviceStateQuery {bureau, temperature: 22}
- quelle température il fait dans la salle de bain ? → ✅ deviceStateQuery {"salle de bain"}
- il fait chaud dans la cuisine → 🟡 temperatureDown {cuisine}
- la cave est à combien ? → 🟡 deviceStateQuery {cave}
- le garage est humide ? → 🟡 deviceStateQuery {humidity, garage}
- le grenier est à quelle température ? → 🟡 deviceStateQuery {grenier}
- il fait froid dans la buanderie → 🟡 temperatureUp {buanderie}
- est-ce que tu peux me dire la température du salon ? → ✅ deviceStateQuery {salon}
- donne-moi la température de la maison → ✅ deviceStateQuery {predefinedRoom: house}
- affiche la température → 🟡 display {temperature}
- dis-moi le taux d'humidité → 🟡 deviceStateQuery {humidity}
- c'est combien la consigne ? → 🟡 deviceStateQuery {setpoint: true}
- mets-moi la température du salon sur l'écran → 🟡 display {temperature, salon}
- surveille la température de la chambre de Zoé → 🟡 alert {temperature, "chambre de Zoé"}
- préviens-moi si la cave gèle → 🟡 alert {temperature, cave, below: 0}
- préviens-moi si l'humidité dépasse 70% → 🟡 alert {humidity, above: 70}
- préviens-moi si le poêle s'éteint → 🟡 alert {text: poêle, state: off}
- alerte si le chauffage tombe en panne → 🟡 alert {thermostat, error: true}
- est-ce que le chauffage fonctionne ? → 🟡 check {chauffage}
- pourquoi il fait froid ? → 🟡 diagnose {temperature}
- le radiateur chauffe ? → 🟡 deviceStateQuery {text: radiateur, heating: true}
- la clim souffle froid ? → 🟡 deviceStateQuery {text: clim, cooling: true}
- le thermostat est en mode quoi ? → 🟡 deviceStateQuery {thermostat, mode: true}
- montre-moi l'historique du chauffage → 🟡 history {thermostat}
- compare la consommation de chauffage → ⚪ energy {chauffage}
- le chauffage a tourné combien de temps ? → ⚪ energy {chauffage, duration: true}
- est-ce que le plancher chauffant est chaud ? → 🟡 deviceStateQuery {text: "plancher chauffant"}

## 11. TV, enceintes, volume

> Matrice : allumer/éteindre × chaînes/sources/apps × volume × multiroom × questions.
> Cible ≈ 290.

### Télé : marche, chaînes, sources, apps

- allume la télé → ✅ turnOnDevice {deviceType: tv}
- allume la télé du salon → ✅ turnOnDevice {tv, salon}
- éteins la télé → ✅ turnOffDevice {tv}
- éteins la télé du salon → ✅ turnOffDevice {tv, salon}
- coupe la télé → ✅ turnOffDevice {tv}
- allume la télévision → ✅ turnOnDevice {tv}
- allume la télé de la chambre → ✅ turnOnDevice {tv, chambre}
- éteins la télé de la chambre → ✅ turnOffDevice {tv, chambre}
- mets la télé en marche → ✅ turnOnDevice {tv}
- allume la Télé salon → ✅ turnOnDevice {tv, salon}
- éteins la Télé salon → ✅ turnOffDevice {tv, salon}
- mets la télé sur la une → 🟡 tvChannel {1}
- mets la télé sur TF1 → 🟡 tvChannel {TF1}
- mets la télé sur France 2 → 🟡 tvChannel {France 2}
- mets la télé sur France 3 → 🟡 tvChannel {France 3}
- mets la télé sur M6 → 🟡 tvChannel {M6}
- mets la télé sur Arte → 🟡 tvChannel {Arte}
- mets la télé sur Canal → 🟡 tvChannel {Canal+}
- mets la télé sur la TNT → 🟡 tvChannel {TNT}
- mets la télé sur les infos → 🟡 tvChannel {infos}
- mets le journal → 🟡 tvChannel {journal}
- mets la télé sur Netflix → 🟡 tvApp {Netflix}
- mets la télé sur YouTube → 🟡 tvApp {YouTube}
- mets la télé sur Disney → 🟡 tvApp {Disney+}
- mets la télé sur Prime → 🟡 tvApp {Prime Video}
- ouvre Netflix sur la télé → 🟡 tvApp {Netflix}
- lance Netflix → 🟡 tvApp {Netflix}
- lance YouTube sur la télé → 🟡 tvApp {YouTube}
- lance Disney+ → 🟡 tvApp {Disney+}
- mets la télé sur l'HDMI 1 → 🟡 tvSource {HDMI1}
- passe la télé sur l'HDMI 2 → 🟡 tvSource {HDMI2}
- mets la source sur la console → 🟡 tvSource {console}
- mets la source sur le lecteur DVD → 🟡 tvSource {lecteur}
- mets la source sur la box → 🟡 tvSource {box}
- mets la télé sur l'ordinateur → 🟡 tvSource {PC}
- passe sur la PS5 → 🟡 tvSource {PS5}
- mets la télé sur la Switch → 🟡 tvSource {Switch}
- change de chaîne → 🟡 tvChannel {next}
- chaîne suivante → 🟡 tvChannel {next}
- chaîne précédente → 🟡 tvChannel {prev}
- mets la chaîne d'avant → 🟡 tvChannel {prev}
- zappe → 🟡 tvChannel {next}
- monte le son de la télé → ✅ volumeUp {tv}
- baisse le son de la télé → ✅ volumeDown {tv}
- mets la télé plus fort → ✅ volumeUp {tv}
- mets la télé moins fort → ✅ volumeDown {tv}
- coupe le son de la télé → 🟡 mute {tv}
- remets le son → 🟡 unmute {tv}
- mets les sous-titres → 🟡 tvSetting {subtitles: on}
- enlève les sous-titres → 🟡 tvSetting {subtitles: off}
- mets la télé en pause → ✅ pauseDevice {tv}
- reprends la télé → 🟡 tvPlay {resume}
- avance de 5 minutes → 🟡 tvSeek {+5min}
- recule de 10 minutes → 🟡 tvSeek {-10min}
- mets la télé en veille → 🟡 tvStandby
- éteins la télé dans 30 minutes → 🟡 sleepTimer {tv, 30min}
- mets la télé en mode cinéma → 🟡 tvPicture {cinema}
- baisse la luminosité de la télé → 🟡 tvPicture {brightness: down}
- mets le mode film → 🟡 tvPicture {film}
- est-ce que la télé est allumée ? → ✅ deviceStateQuery {tv, state: allumée}
- la télé est sur quelle chaîne ? → 🟡 deviceStateQuery {tv, channel: true}
- qu'est-ce qui passe à la télé ? → 🟡 tvNow {channel: true}
- c'est quoi ce film ? → 🟡 tvNow {identify: true}
- montre-moi le programme → 🟡 tvGuide
- qu'est-ce qu'il y a ce soir à la télé ? → 🟡 tvGuide {when: soir}
- y a quoi au cinéma ce soir ? → ⚪ cinema {when: soir}
- cherche un film à regarder → 🟡 tvSearch {movie: true}
- mets un dessin animé pour Zoé → 🟡 tvApp {dessin animé}
- mets un film pour les enfants → 🟡 tvSearch {enfants: true}
- mets le match → 🟡 tvChannel {sport}
- mets le foot → 🟡 tvChannel {foot}
- mets la télé sur la chaîne sport → 🟡 tvChannel {sport}
- mets le JT de 20h → 🟡 tvChannel {journal, 20h}
- programme un enregistrement → ⚪ tvRecord
- enregistre le match → ⚪ tvRecord {match: true}
- mets la télé sur la webcam du jardin → 🟡 tvSource {camera}

### Volume, son, enceintes

- monte le volume → ✅ volumeUp
- baisse le volume → ✅ volumeDown
- augmente le volume → ✅ volumeUp
- réduis le volume → ✅ volumeDown
- diminue le volume → ✅ volumeDown
- monte le son → ✅ volumeUp
- baisse le son → ✅ volumeDown
- mets le volume à 30 → ✅ setVolume {number: 30}
- mets le son à 50 → ✅ setVolume {number: 50}
- règle le volume à 20 → ✅ setVolume {number: 20}
- mets le volume à 10 → ✅ setVolume {number: 10}
- mets le volume à 70 → ✅ setVolume {number: 70}
- mets le volume à 100 → ✅ setVolume {number: 100}
- mets le volume au maximum → 🟡 setVolume {max: true}
- mets le volume au minimum → 🟡 setVolume {min: true}
- mets le volume à zéro → 🟡 mute
- coupe le son → 🟡 mute
- mets en sourdine → 🟡 mute
- remets le son → 🟡 unmute
- monte le volume de la télé → ✅ volumeUp {tv}
- baisse le volume de la télé → ✅ volumeDown {tv}
- monte le volume de la barre de son → ✅ volumeUp {speaker, text: "barre de son"}
- baisse le volume de l'enceinte → ✅ volumeDown {speaker}
- mets le volume de la cuisine à 30 → ✅ setVolume {number: 30, speaker, cuisine}
- mets le volume du salon à 50 → ✅ setVolume {number: 50, speaker, salon}
- monte un peu le son → ✅ volumeUp {nuance: slightly}
- baisse un peu le son → ✅ volumeDown {nuance: slightly}
- monte beaucoup le son → ✅ volumeUp {nuance: strongly}
- baisse beaucoup le son → ✅ volumeDown {nuance: strongly}
- monte le son de la musique → ✅ volumeUp
- baisse le son de la musique → ✅ volumeDown
- le son est trop fort → 🟡 volumeDown
- le son est trop faible → 🟡 volumeUp
- mets le son plus doux → 🟡 volumeDown
- mets le son plus fort → ✅ volumeUp
- monte le son de 10 → 🟡 volumeUp {number: 10}
- baisse le son de 20 → 🟡 volumeDown {number: 20}
- mets le son à la moitié → 🟡 setVolume {number: 50}
- mets le son au quart → 🟡 setVolume {number: 25}
- monte le son d'un cran → 🟡 volumeUp {step: 1}
- baisse le son d'un cran → 🟡 volumeDown {step: 1}
- monte le son de deux crans → 🟡 volumeUp {step: 2}
- mets le volume à 30 dans la cuisine → ✅ setVolume {number: 30, cuisine}
- mets le volume à 20 dans la chambre → ✅ setVolume {number: 20, chambre}
- monte le volume de l'enceinte du salon → ✅ volumeUp {speaker, salon}
- baisse le son de la barre de son → ✅ volumeDown {speaker, text: "barre de son"}
- mets la musique plus fort → ✅ volumeUp
- mets la musique moins fort → ✅ volumeDown
- coupe la musique → ✅ pauseDevice {text: musique}
- mets la musique en pause → ✅ pauseDevice
- remets la musique → 🟡 control-music {command: resume}
- reprends la musique → 🟡 control-music {command: resume}
- chanson suivante → 🟡 control-music {command: skip}
- passe la chanson → 🟡 control-music {command: skip}
- chanson précédente → 🟡 control-music {command: previous}
- remets la chanson d'avant → 🟡 control-music {command: previous}
- arrête la musique → ✅ pauseDevice {text: musique}
- stop la musique → ✅ pauseDevice {text: musique}
- mets de la musique dans le salon → ✅ playMusic {salon}
- mets de la musique dans la cuisine → ✅ playMusic {cuisine}
- joue de la musique partout → 🟡 playMusic {predefinedRoom: house}
- mets la même musique partout → 🟡 multiroom {all: true}
- mets la musique dans toutes les pièces → 🟡 multiroom {all: true}
- coupe la musique dans la chambre → 🟡 stopMusic {chambre}
- éteins l'enceinte du bureau → ✅ turnOffDevice {speaker, bureau}
- allume l'enceinte du salon → ✅ turnOnDevice {speaker, salon}
- allume la barre de son → ✅ turnOnDevice {speaker, text: "barre de son"}
- éteins la barre de son → ✅ turnOffDevice {speaker, text: "barre de son"}
- allume l'ampli → 🟡 turnOnDevice {speaker, text: ampli}
- éteins l'ampli → 🟡 turnOffDevice {speaker, text: ampli}
- mets la chaîne hi-fi → 🟡 turnOnDevice {speaker, text: "chaîne hi-fi"}
- allume le home cinéma → ✅ turnOnDevice {speaker, text: "home cinéma"}
- éteins le home cinéma → ✅ turnOffDevice {speaker, text: "home cinéma"}
- mets le home cinéma en mode film → 🟡 setSpeakerMode {film}
- mets le son en stéréo → 🟡 setSpeakerMode {stereo}
- mets le son en surround → 🟡 setSpeakerMode {surround}
- mets le caisson de basse plus fort → 🟡 setSubwoofer {up: true}
- mets les basses plus fortes → 🟡 setEqualizer {bass: up}
- mets les aigus plus doux → 🟡 setEqualizer {treble: down}
- mets l'égaliseur en voix → 🟡 setEqualizer {mode: voix}
- mets le mode nuit sur la barre de son → 🟡 setSpeakerMode {nuit}
- augmente le volume de 5 → 🟡 volumeUp {number: 5}

### Sources, multiroom, radio, playlists

- mets la musique sur l'enceinte du salon → 🟡 playMusic {salon, target: speaker}
- joue la playlist dans la cuisine → ✅ playMusic {cuisine}
- mets ma playlist dans le bureau → ✅ playMusic {bureau}
- diffuse la musique dans toute la maison → 🟡 multiroom {all: true}
- groupe toutes les enceintes → 🟡 multiroom {group: all}
- mets le salon et la cuisine ensemble → 🟡 multiroom {group: [salon, cuisine]}
- dégroupe les enceintes → 🟡 multiroom {ungroup: true}
- enlève la chambre du groupe → 🟡 multiroom {remove: chambre}
- mets la télé et la barre de son ensemble → 🟡 multiroom {tv: true}
- joue dans la cuisine ce qui passe au salon → 🟡 multiroom {follow: salon}
- mets la radio dans la cuisine → ⚪ radio {cuisine}
- mets France Info → ⚪ radio {station: France Info}
- mets RTL2 → ⚪ radio {station: RTL2}
- mets Europe 1 → ⚪ radio {station: Europe 1}
- mets une radio jazz → ⚪ radio {genre: jazz}
- mets la radio, n'importe laquelle → ⚪ radio
- change de station → ⚪ radio {next: true}
- mets la webradio → ⚪ radio
- joue un podcast → ⚪ podcast
- reprends le podcast d'hier → ⚪ podcast {resume: true}
- mets France Culture → ⚪ radio {station: France Culture}
- joue ma playlist Spotify → 🟡 playMusic {source: spotify}
- mets Spotify → 🟡 playMusic {source: spotify}
- mets Deezer → 🟡 playMusic {source: deezer}
- mets de la musique depuis mon téléphone → 🟡 playMusic {source: phone}
- lance un album → 🟡 playMusic {album: true}
- joue l'album complet → 🟡 playMusic {album: true}
- mets l'artiste en aléatoire → 🟡 playMusic {shuffle: true}
- mets en lecture aléatoire → 🟡 control-music {shuffle: true}
- active la répétition → 🟡 control-music {repeat: true}
- désactive la répétition → 🟡 control-music {repeat: false}
- mets cette chanson en boucle → 🟡 control-music {loop: true}
- ajoute à ma playlist → 🟡 playlist {add: current}
- sauvegarde cette chanson → 🟡 playlist {add: current}
- c'est quoi cette chanson ? → 🟡 musicIdentify
- qui chante ça ? → 🟡 musicIdentify
- quel est le titre ? → 🟡 musicIdentify
- mets la même chanson → 🟡 playMusic {same: true}
- cherche une chanson → 🟡 search-music
- cherche du jazz → 🟡 search-music {term: jazz}
- mets du jazz → ✅ playMusic {text: jazz}
- mets du rock → ✅ playMusic {text: rock}
- mets de la variété française → ✅ playMusic {text: "variété française"}
- mets du classique → ✅ playMusic {text: classique}
- mets de la musique pour enfants → ✅ playMusic {text: "musique pour enfants"}
- mets une berceuse pour Zoé → 🟡 playMusic {text: berceuse, room: "chambre de Zoé"}
- mets de la musique de Noël → ✅ playMusic {text: "musique de Noël"}
- mets de l'ambiance lounge → ✅ playMusic {text: lounge}
- mets du reggae → ✅ playMusic {text: reggae}
- mets du rap → ✅ playMusic {text: rap}
- mets du piano → ✅ playMusic {text: piano}
- mets de la musique douce pour dormir → ✅ playMusic {text: "musique douce"}
- mets de la musique entraînante → ✅ playMusic {text: entraînante}
- mets la musique du film → 🟡 playMusic {film: true}
- mets la bande originale → 🟡 playMusic {soundtrack: true}
- mets de la musique pour le dîner → ✅ playMusic {text: "musique dîner"}
- mets de la musique de fond → ✅ playMusic {text: "musique de fond"}
- mets de la musique pour faire le ménage → ✅ playMusic {text: "musique ménage"}
- mets de la musique pour le sport → ✅ playMusic {text: "musique sport"}

## 12. Prises, interrupteurs, jardin, portail, capteurs

> Matrice : prises/appareils branchés × jardin/piscine/portail × capteurs & mesures.
> Cible ≈ 200.

### Prises & interrupteurs

- allume la prise → ✅ turnOnDevice {switch}
- éteins la prise → ✅ turnOffDevice {switch}
- allume la prise du salon → ✅ turnOnDevice {switch, salon}
- éteins la prise de la buanderie → ✅ turnOffDevice {switch, buanderie}
- allume la prise du garage → ✅ turnOnDevice {switch, garage}
- éteins la prise du garage → ✅ turnOffDevice {switch, garage}
- allume la multiprise → ✅ turnOnDevice {switch}
- éteins la multiprise → ✅ turnOffDevice {switch}
- coupe la prise → ✅ turnOffDevice {switch}
- allume l'interrupteur → ✅ turnOnDevice {switch}
- éteins l'interrupteur → ✅ turnOffDevice {switch}
- allume la prise du chargeur → 🟡 turnOnDevice {switch, text: chargeur}
- coupe la prise du fer à repasser → ✅ turnOffDevice {switch, text: "fer à repasser"}
- éteins la prise de la machine à laver → 🟡 turnOffDevice {switch, text: "machine à laver"}
- allume la prise de la lampe → 🟡 turnOnDevice {switch, text: lampe}
- éteins la prise de la télé → 🟡 turnOffDevice {switch, text: télé}
- coupe la prise de la box → 🟡 turnOffDevice {switch, text: box}
- allume la prise du ventilateur → 🟡 turnOnDevice {switch, text: ventilateur}
- éteins la prise de l'aspirateur → 🟡 turnOffDevice {switch, text: aspirateur}
- allume la prise du sapin → 🟡 turnOnDevice {switch, text: sapin}
- éteins la prise de la hotte → 🟡 turnOffDevice {switch, text: hotte}
- allume la prise du micro-ondes → 🟡 turnOnDevice {switch, text: "micro-ondes"}
- éteins la prise de la cafetière → 🟡 turnOffDevice {switch, text: cafetière}
- coupe la prise du chargeur de Tom → 🟡 turnOffDevice {switch, text: "chargeur de Tom"}
- allume la prise de la terrasse → 🟡 turnOnDevice {switch, terrasse}
- éteins les prises → ✅ turnOffDevice {switch, plurial}
- allume toutes les prises → ✅ turnOnDevice {switch, plurial}
- éteins la prise du bureau → ✅ turnOffDevice {switch, bureau}
- allume la prise de la cuisine → ✅ turnOnDevice {switch, cuisine}
- éteins la prise de la chambre → ✅ turnOffDevice {switch, chambre}
- coupe toutes les prises → ✅ turnOffDevice {switch, plurial}
- éteins les prises inutiles → 🟡 turnOffDevice {switch, plurial, idle: true}
- éteins la prise, ça consomme → 🟡 turnOffDevice {switch}
- est-ce que la prise du garage est allumée ? → ✅ deviceStateQuery {switch, garage, state: allumée}
- la prise de la buanderie est éteinte ? → ✅ deviceStateQuery {switch, buanderie, state: éteinte}
- est-ce que le fer est branché ? → 🟡 deviceStateQuery {text: fer}
- est-ce que la machine à laver tourne ? → 🟡 deviceStateQuery {text: "machine à laver", running: true}
- la machine est finie ? → 🟡 deviceStateQuery {text: machine, done: true}
- est-ce que le chargeur consomme ? → ⚪ energy {chargeur}
- quelle prise consomme le plus ? → ⚪ energy {switch, top: true}
- coupe la prise du chargeur la nuit → 🟡 schedule {switch, chargeur, nuit}
- éteins toutes les prises la nuit → 🟡 schedule {switch, plurial, nuit}
- éteins la box, on n'en a pas besoin → 🟡 turnOffDevice {switch, text: box}
- allume la box → 🟡 turnOnDevice {switch, text: box}
- redémarre la box → 🟡 restartDevice {box}
- allume le chargeur de la voiture → ⚪ evCharge
- arrête la charge de la voiture → ⚪ evCharge {stop: true}
- lance la charge de la voiture cette nuit → ⚪ evCharge {nuit: true}
- allume la prise du robot aspirateur → 🟡 turnOnDevice {switch, text: robot}
- éteins le robot aspirateur → 🟡 turnOffDevice {text: robot}
- allume la prise du sèche-linge → 🟡 turnOnDevice {switch, text: "sèche-linge"}
- éteins la prise du sèche-linge → 🟡 turnOffDevice {switch, text: "sèche-linge"}
- allume la prise de la perceuse → 🟡 turnOnDevice {switch, text: perceuse}
- éteins la prise de l'atelier → 🟡 turnOffDevice {switch, atelier}
- allume toutes les prises du garage → 🟡 turnOnDevice {switch, garage, plurial}
- éteins les prises du bureau → ✅ turnOffDevice {switch, bureau, plurial}
- allume la prise de la sono → 🟡 turnOnDevice {switch, text: sono}
- coupe la prise du vidéoprojecteur → 🟡 turnOffDevice {switch, text: vidéoprojecteur}
- allume la prise du vidéoprojecteur → 🟡 turnOnDevice {switch, text: vidéoprojecteur}
- éteins la prise du congélateur → ⛔ (jamais couper un congélateur)

### Jardin, arrosage, piscine, portail, garage

- lance l'arrosage → ✅ turnOnDevice {text: arrosage}
- arrête l'arrosage → ✅ turnOffDevice {text: arrosage}
- lance l'arrosage du jardin → ✅ turnOnDevice {text: arrosage, jardin}
- arrose le potager → 🟡 irrigation {potager}
- arrose la terrasse → 🟡 irrigation {terrasse}
- arrose les plantes → 🟡 irrigation {plantes}
- arrose les fleurs → 🟡 irrigation {fleurs}
- arrose la pelouse → 🟡 irrigation {pelouse}
- lance l'arrosage 10 minutes → 🟡 irrigation {duration: 10min}
- arrose pendant 5 minutes → 🟡 irrigation {duration: 5min}
- arrête l'arrosage, il pleut → 🟡 irrigation {off: true}
- mets l'arrosage tous les jours à 6h → 🟡 schedule {arrosage, 06:00}
- programme l'arrosage le matin → 🟡 schedule {arrosage, matin}
- désactive l'arrosage → 🟡 irrigation {off: true}
- ouvre le portail → ✅ openDevice {text: portail}
- ferme le portail → ✅ closeDevice {text: portail}
- ouvre le portail pour la voiture → 🟡 openDevice {text: portail}
- ouvre le portail, quelqu'un arrive → 🟡 openDevice {text: portail}
- ouvre le garage → ✅ openDevice {text: garage}
- ferme le garage → ✅ closeDevice {text: garage}
- ouvre la porte du garage → ✅ openDevice {text: garage}
- allume la lumière du portail → 🟡 turnOnDevice {light, text: portail}
- allume la lumière de l'allée → 🟡 turnOnDevice {light, text: allée}
- allume les lumières du jardin → ✅ turnOnDevice {light, jardin, plurial}
- éteins les lumières du jardin → ✅ turnOffDevice {light, jardin, plurial}
- allume l'éclairage de la terrasse → ✅ turnOnDevice {light, terrasse}
- allume la fontaine → 🟡 turnOnDevice {text: fontaine}
- éteins la fontaine → 🟡 turnOffDevice {text: fontaine}
- allume la pompe de la piscine → 🟡 turnOnDevice {text: "pompe piscine"}
- éteins la pompe de la piscine → 🟡 turnOffDevice {text: "pompe piscine"}
- mets le robot de piscine → 🟡 turnOnDevice {text: "robot piscine"}
- la piscine est à combien ? → ⚪ poolTemp
- chauffe la piscine → ⚪ poolHeat
- arrête de chauffer la piscine → ⚪ poolHeat {off: true}
- allume l'éclairage de la piscine → 🟡 turnOnDevice {light, text: piscine}
- allume le sauna → 🟡 turnOnDevice {text: sauna}
- éteins le sauna → 🟡 turnOffDevice {text: sauna}
- mets le jacuzzi en route → 🟡 turnOnDevice {text: jacuzzi}
- éteins le jacuzzi → 🟡 turnOffDevice {text: jacuzzi}
- mets le jacuzzi à 38 → 🟡 setTemperature {38, text: jacuzzi}
- allume le barbecue → 🟡 turnOnDevice {text: barbecue}
- éteins le barbecue → 🟡 turnOffDevice {text: barbecue}
- allume le chauffage de la terrasse → 🟡 turnOnDevice {text: "chauffage terrasse"}
- éteins le chauffage de la terrasse → 🟡 turnOffDevice {text: "chauffage terrasse"}
- ouvre le store de la terrasse → ✅ openDevice {shutter, terrasse}
- ferme la pergola → 🟡 closeDevice {text: pergola}
- ouvre la pergola → 🟡 openDevice {text: pergola}
- allume le portail et l'allée → 🟡 turnOnDevice {light, rooms: [portail, allée]}
- arrose le jardin demain matin → 🟡 schedule {arrosage, demain-matin}
- vérifie que le portail est fermé → 🟡 check {portail}
- est-ce que le portail est ouvert ? → ✅ deviceStateQuery {text: portail, state: ouvert}
- le garage est ouvert ? → ✅ deviceStateQuery {text: garage, state: ouvert}
- est-ce que la porte du garage est fermée ? → ✅ deviceStateQuery {text: garage, state: fermé}
- il reste l'arrosage allumé ? → 🟡 check {arrosage}
- éteins l'arrosage, ça suffit → 🟡 irrigation {off: true}
- allume le projecteur du jardin → 🟡 turnOnDevice {light, jardin, text: projecteur}
- allume les spots de la terrasse → ✅ turnOnDevice {light, terrasse, plurial}
- allume les bornes de l'allée → 🟡 turnOnDevice {light, text: allée}
- mets le portail en automatique → 🟡 portail {auto: true}
- ouvre le portail piéton → 🟡 openDevice {text: "portail piéton"}
- ouvre la porte de service → 🟡 openDevice {text: "porte de service"}
- ferme la porte de service → 🟡 closeDevice {text: "porte de service"}
- arrose le figuier → 🟡 irrigation {figuier}
- arrose le potager le matin → 🟡 schedule {irrigation, potager, matin}
- mets l'arrosage en pause → 🟡 irrigation {pause: true}
- reprends l'arrosage → 🟡 irrigation {resume: true}

### Capteurs & mesures

- il fait combien dans le bureau ? → ✅ deviceStateQuery {bureau}
- il fait combien au garage ? → ✅ deviceStateQuery {garage}
- il fait combien dehors sur la terrasse ? → 🟡 deviceStateQuery {terrasse}
- il y a du mouvement au salon ? → 🟡 deviceStateQuery {motion, salon}
- est-ce qu'il y a quelqu'un dans l'entrée ? → 🟡 deviceStateQuery {motion, entrée}
- la porte d'entrée est ouverte ? → 🟡 deviceStateQuery {door, entrée}
- les fenêtres sont fermées ? → 🟡 check {windows}
- est-ce qu'il y a une fuite d'eau ? → 🟡 deviceStateQuery {leak}
- la buanderie est sèche ? → 🟡 deviceStateQuery {leak, buanderie}
- il y a de la fumée ? → 🟡 deviceStateQuery {smoke}
- est-ce que le détecteur de fumée sonne ? → 🟡 deviceStateQuery {smoke, alarm: true}
- le détecteur de CO sonne ? → 🟡 deviceStateQuery {co, alarm: true}
- il y a du gaz ? → 🟡 deviceStateQuery {gas}
- quelle est la qualité de l'air ? → ⚪ airQuality
- il y a combien de CO2 dans la chambre ? → ⚪ airQuality {co2, chambre}
- l'air est pollué dehors ? → ⚪ airQuality {outside: true}
- quel est le taux de pollen ? → ⚪ pollen
- il y a des UV dehors ? → ⚪ uv
- quelle est la luminosité dehors ? → 🟡 deviceStateQuery {luminosity, outside: true}
- il fait jour ou nuit ? → 🟡 dayNight
- le soleil est levé ? → 🟡 sun {up: true}
- à quelle heure se couche le soleil ? → 🟡 sun {set: true}
- à quelle heure se lève le soleil ? → 🟡 sun {rise: true}
- il fait encore jour ? → 🟡 sun {up: true}
- est-ce que quelqu'un est passé dans le couloir ? → 🟡 presence {couloir}
- il y a du bruit dans le salon ? → 🟡 sound {salon}
- quel est le niveau sonore ? → 🟡 sound {level: true}
- la chambre est calme ? → 🟡 sound {chambre}
- il y a du monde à la maison ? → 🟡 presence
- combien de personnes sont là ? → 🟡 presence {count: true}
- il y a quelqu'un devant la porte ? → 🟡 presence {entrée}
- quelqu'un a sonné ? → 🟡 doorbell
- qui a sonné ? → 🟡 doorbell {identify: true}
- la porte est verrouillée ? → 🟡 deviceStateQuery {lock, state: locked}
- est-ce que la fenêtre de la cuisine est ouverte ? → 🟡 deviceStateQuery {window, cuisine}
- est-ce qu'il pleut sur la terrasse ? → 🟡 rain {terrasse}
- quel est le vent dehors ? → ✅ askWeather
- la vitesse du vent ? → ✅ askWeather
- quelle est l'humidité dehors ? → ✅ askWeather
- quelle est la pression atmosphérique ? → 🟡 weather {pressure: true}
- est-ce qu'il va pleuvoir ? → 🟡 weather {forecast: rain}
- il va faire beau demain ? → 🟡 weather {forecast: demain}
- quelle est la météo de demain ? → 🟡 weather {forecast: demain}
- il va geler cette nuit ? → 🟡 weather {forecast: frost}
- est-ce qu'il y a une alerte météo ? → 🟡 weather {alert: true}
- est-ce qu'il y a des orages ? → 🟡 weather {storm: true}
- il y a du vent, ferme les volets → 🟡 closeDevice {shutter, plurial}
- il pleut, rentre le linge → ⚪ reminder {text: linge}
- quel est le taux de CO2 du salon ? → ⚪ airQuality {co2, salon}
- montre-moi les capteurs → 🟡 listSensors
- quels capteurs sont en alerte ? → 🟡 listSensors {alert: true}
- la pile du capteur est faible ? → 🟡 battery {sensor}
- quel capteur a une pile faible ? → 🟡 battery {low: true}

## 13. Sécurité : serrures, alarme, caméras, gestes

> Matrice : portes/serrures × alarme/zones × caméras/modes × gestes × interphone.
> Cible ≈ 160.

### Serrures & portes

- verrouille la porte d'entrée → 🟡 lockDoor {entrée}
- déverrouille la porte d'entrée → 🟡 unlockDoor {entrée}
- ferme la porte à clé → 🟡 lockDoor
- ouvre la porte d'entrée → 🟡 unlockDoor {entrée}
- verrouille toutes les portes → 🟡 lockDoors
- déverrouille toutes les portes → 🟡 unlockDoors
- verrouille la porte de service → 🟡 lockDoor {"porte de service"}
- verrouille la porte du garage → 🟡 lockDoor {garage}
- déverrouille le portail → 🟡 unlockDoor {portail}
- la porte est-elle fermée à clé ? → 🟡 deviceStateQuery {lock, entrée}
- est-ce que tout est verrouillé ? → 🟡 check {locks}
- vérifie que la porte est fermée → 🟡 check {door, entrée}
- ouvre la porte d'entrée, j'ai les mains pleines → 🟡 unlockDoor {entrée}
- ouvre-moi → 🟡 unlockDoor {entrée}
- laisse la porte ouverte → 🟡 unlockDoor {entrée}
- ne ferme pas la porte → 🟡 unlockDoor {entrée}
- verrouille après moi → 🟡 lockDoor
- mets la porte d'entrée en mode séjour → 🟡 lockMode {entrée, sejour}
- mets la porte en mode nuit → 🟡 lockMode {nuit}
- ouvre le portail pour le facteur → 🟡 openDevice {portail}
- ouvre la porte du garage à distance → 🟡 openDevice {garage}
- ferme la porte, il y a un courant d'air → 🟡 closeDevice {door}
- la porte de la terrasse est ouverte ? → 🟡 deviceStateQuery {door, terrasse}
- est-ce que la porte du garage est restée ouverte ? → 🟡 check {garage}
- la porte d'entrée est-elle fermée ? → 🟡 deviceStateQuery {door, entrée}
- verrouille la porte de la cave → 🟡 lockDoor {cave}
- ouvre la porte du cellier → 🟡 unlockDoor {cellier}
- la serrure est-elle verrouillée ? → 🟡 deviceStateQuery {lock}
- change le code de la serrure → ⚪ lockCode
- ajoute un code pour la nounou → ⚪ lockCode {user: nounou}
- supprime le code de Tom → ⚪ lockCode {remove: Tom}
- la porte a été ouverte ? → 🟡 history {door, entrée}
- qui est entré aujourd'hui ? → 🟡 history {entrées}
- à quelle heure est rentrée Léa ? → 🟡 history {user: Léa}
- est-ce que quelqu'un est entré pendant qu'on était absents ? → 🟡 history {entrées}
- montre-moi l'historique des portes → 🟡 history {doors}
- la porte s'est ouverte à quelle heure ? → 🟡 history {door}
- verrouille le garage → 🟡 lockDoor {garage}
- ouvre le portail, je suis devant → 🟡 openDevice {portail}
- ouvre la porte de la cave → 🟡 unlockDoor {cave}
- la porte de service est fermée ? → 🟡 deviceStateQuery {door, "porte de service"}
- verrouille la porte d'entrée pour la nuit → 🟡 lockDoor {entrée}
- déverrouille, je rentre → 🟡 unlockDoor
- laisse la porte d'entrée ouverte, j'attends quelqu'un → 🟡 unlockDoor {entrée}
- verrouille tout avant de dormir → 🟡 lockDoors
- est-ce que les portes sont fermées à clé ? → 🟡 check {locks}
- ouvre la porte du garage pour rentrer → 🟡 openDevice {garage}
- bloque la porte ouverte → 🟡 holdDoor {entrée}
- mets la porte en mode automatique → 🟡 lockMode {auto}
- la serrure n'a plus de pile → 🟡 battery {lock}
- la porte est bloquée → 🟡 deviceIssue {lock}

### Alarme, surveillance, caméras

- mets l'alarme → 🟡 alarmOn
- active l'alarme → 🟡 alarmOn
- désactive l'alarme → 🟡 alarmOff
- enlève l'alarme → 🟡 alarmOff
- mets l'alarme en mode nuit → 🟡 alarmOn {mode: nuit}
- mets l'alarme en mode absent → 🟡 alarmOn {mode: absent}
- mets l'alarme en mode séjour → 🟡 alarmOn {mode: sejour}
- active l'alarme partielle → 🟡 alarmOn {mode: partielle}
- active la surveillance → 🟡 cameraArm
- coupe la surveillance → 🟡 cameraDisarm
- désactive les caméras → 🟡 cameraDisarm
- mets les caméras en marche → 🟡 cameraArm
- surveille la maison → 🟡 cameraArm
- préviens-moi si quelqu'un entre → 🟡 alert {intrusion: true}
- alerte en cas d'intrusion → 🟡 alert {intrusion: true}
- préviens-moi en cas de mouvement → 🟡 alert {motion: true}
- préviens-moi si une porte s'ouvre la nuit → 🟡 alert {door: true, when: nuit}
- préviens-moi si une fenêtre s'ouvre → 🟡 alert {window: true}
- préviens-moi si le détecteur de fumée se déclenche → 🟡 alert {smoke: true}
- préviens-moi s'il y a une fuite d'eau → 🟡 alert {leak: true}
- appelle-moi si l'alarme sonne → 🟡 alert {alarm: true}
- envoie-moi une photo si quelqu'un approche → 🟡 alert {camera: true, photo: true}
- est-ce que l'alarme est activée ? → 🟡 deviceStateQuery {alarm}
- l'alarme est en quel mode ? → 🟡 deviceStateQuery {alarm, mode: true}
- est-ce que la surveillance est active ? → 🟡 deviceStateQuery {camera}
- pourquoi l'alarme a sonné ? → 🟡 history {alarm}
- l'alarme a sonné cette nuit ? → 🟡 history {alarm, when: nuit}
- désactive l'alarme, c'est moi → 🟡 alarmOff
- coupe la sirène → 🟡 alarmSilence
- arrête l'alarme → 🟡 alarmOff
- fausse alerte, désactive → 🟡 alarmOff
- c'est une fausse alerte → 🟡 alarmOff
- mets la sirène en test → 🟡 alarmTest
- teste l'alarme → 🟡 alarmTest
- teste le détecteur de fumée → 🟡 alarmTest {smoke}
- désactive la zone jardin → 🟡 alarmZone {jardin, off: true}
- active la zone garage → 🟡 alarmZone {garage, on: true}
- ignore le chat dans l'alarme → 🟡 alarmPet {ignore: true}
- mets l'alarme en mode animal → 🟡 alarmOn {mode: animal}
- préviens-moi si Pixel sort → 🟡 alert {pet: Pixel}
- le portail est-il sous surveillance ? → 🟡 deviceStateQuery {camera, portail}
- montre-moi la caméra du salon → 🟡 describe-camera {salon}
- montre-moi la caméra de l'entrée → 🟡 describe-camera {entrée}
- qu'est-ce que voit la caméra du jardin ? → 🟡 describe-camera {jardin}
- il y a quelqu'un devant la caméra ? → 🟡 describe-camera {entrée}
- décris ce que tu vois à l'entrée → 🟡 describe-camera {entrée}
- regarde la caméra de la cuisine → 🟡 describe-camera {cuisine}
- est-ce que la caméra marche ? → 🟡 deviceStateQuery {camera}
- la caméra est hors ligne → 🟡 deviceIssue {camera}
- montre-moi le flux de la caméra → 🟡 cameraStream
- affiche la caméra sur la télé → 🟡 tvSource {camera}
- préviens-moi si quelqu'un sonne → 🟡 alert {doorbell: true}
- qui est à la porte ? → 🟡 describe-camera {entrée}
- parle dans l'interphone → ⚪ intercom {talk: true}
- réponds à l'interphone → ⚪ intercom
- ouvre au livreur → 🟡 openDevice {portail}

### Vision, modes de caméra, gestes

- regarde la caméra → 🟡 describe-camera
- décris-moi ce que tu vois → 🟡 describe-camera
- il y a quelqu'un ? → 🟡 describe-camera
- il y a un chat dehors ? → 🟡 describe-camera {pet: true}
- est-ce que le chat est rentré ? → 🟡 describe-camera {pet: Pixel}
- qu'est-ce qu'il y a dans le jardin ? → 🟡 describe-camera {jardin}
- surveille la porte d'entrée → 🟡 cameraArm {entrée}
- préviens-moi si un animal passe → 🟡 alert {pet: true}
- mets la caméra en mode présence → 🟡 visionMode {presence}
- mets la caméra en mode animal → 🟡 visionMode {pet}
- mets la caméra en mode entrée → 🟡 visionMode {entrance}
- mets la caméra en mode courses → 🟡 visionMode {grocery}
- mets la caméra en mode gestes → 🟡 visionMode {commands}
- désactive l'analyse de la caméra → 🟡 visionMode {none}
- regarde le frigo et dis-moi ce qu'il manque → 🟡 add-camera-items-to-shopping {frigo}
- regarde le placard → 🟡 add-camera-items-to-shopping {placard}
- ajoute ce que tu vois dans le frigo à la liste → 🟡 add-camera-items-to-shopping {frigo}
- photographie le frigo → 🟡 describe-camera {frigo}
- combien de personnes devant la caméra ? → 🟡 describe-camera {count: true}
- est-ce que Zoé joue dans le jardin ? → 🟡 describe-camera {jardin, user: Zoé}
- est-ce que Tom est rentré ? → 🟡 presence {user: Tom}
- la caméra a vu quelque chose cette nuit ? → 🟡 history {camera, when: nuit}
- montre-moi les événements de la caméra → 🟡 history {camera}
- qu'est-ce qui a déclenché la caméra ? → 🟡 history {camera}
- je fais un pouce levé, tu vois ? → 🟡 gesture {thumb-up}
- poing fermé → 🟡 gesture {fist}
- victoire → 🟡 gesture {victory}
- signe OK → 🟡 gesture {ok}
- deux doigts → 🟡 gesture {two}
- trois doigts → 🟡 gesture {three}
- quatre doigts → 🟡 gesture {four}
- salut de la main → 🟡 gesture {wave}
- balayage à gauche → 🟡 gesture {swipe-left}
- balayage à droite → 🟡 gesture {swipe-right}
- pousse → 🟡 gesture {push}
- tire → 🟡 gesture {pull}
- je te fais signe de la main → 🟡 gesture {wave}
- j'ai levé le pouce → 🟡 gesture {thumb-up}
- associe le geste au salon → 🟡 gestureBind {gesture: victory, action: salon}
- quand je lève le pouce, allume le salon → 🟡 gestureBind {thumb-up, light: salon}
- le geste victoire éteint tout → 🟡 gestureBind {victory, off: all}
- désactive les gestes → 🟡 visionMode {gestures: off}

## 14. Électroménager, robot, corvées

> Matrice : lave-linge/vaisselle/four/café × robot & ménage × corvées & rappels.
> Cible ≈ 170.

### Lave-linge, lave-vaisselle, four, café

- lance la machine à laver → 🟡 startAppliance {"machine à laver"}
- mets la machine en route → 🟡 startAppliance {machine}
- démarre le lave-linge → 🟡 startAppliance {"lave-linge"}
- lance un programme à 30° → 🟡 applianceProgram {30}
- lance un programme coton → 🟡 applianceProgram {coton}
- lance un programme rapide → 🟡 applianceProgram {rapide}
- lance le programme éco → 🟡 applianceProgram {eco}
- mets la machine en départ différé à 23h → 🟡 applianceDelay {23:00}
- programme la machine pour cette nuit → 🟡 applianceDelay {nuit}
- démarre la machine dans 2 heures → 🟡 applianceDelay {2h}
- la machine a fini ? → 🟡 deviceStateQuery {machine, done: true}
- est-ce que le linge est fini ? → 🟡 deviceStateQuery {machine, done: true}
- préviens-moi quand la machine a fini → 🟡 alert {machine, done: true}
- arrête la machine → 🟡 stopAppliance {machine}
- mets la machine en pause → 🟡 pauseAppliance {machine}
- combien de temps reste-t-il à la machine ? → 🟡 deviceStateQuery {machine, remaining: true}
- lance le lave-vaisselle → 🟡 startAppliance {"lave-vaisselle"}
- démarre le lave-vaisselle → 🟡 startAppliance {"lave-vaisselle"}
- lance le programme intensif → 🟡 applianceProgram {"lave-vaisselle", intensif}
- lance le programme rapide du lave-vaisselle → 🟡 applianceProgram {"lave-vaisselle", rapide}
- lance le programme éco du lave-vaisselle → 🟡 applianceProgram {"lave-vaisselle", eco}
- lance le lave-vaisselle cette nuit → 🟡 applianceDelay {"lave-vaisselle", nuit}
- mets le lave-vaisselle en différé → 🟡 applianceDelay {"lave-vaisselle"}
- le lave-vaisselle a fini ? → 🟡 deviceStateQuery {"lave-vaisselle", done: true}
- préviens-moi quand le lave-vaisselle a fini → 🟡 alert {"lave-vaisselle", done: true}
- arrête le lave-vaisselle → 🟡 stopAppliance {"lave-vaisselle"}
- lance le sèche-linge → 🟡 startAppliance {"sèche-linge"}
- mets le linge au sèche-linge → 🟡 startAppliance {"sèche-linge"}
- le sèche-linge a fini ? → 🟡 deviceStateQuery {"sèche-linge", done: true}
- arrête le sèche-linge → 🟡 stopAppliance {"sèche-linge"}
- lance le four → 🟡 startAppliance {four}
- préchauffe le four à 180 → 🟡 ovenSet {180, preheat: true}
- mets le four à 200 → 🟡 ovenSet {200}
- mets le four en chaleur tournante → 🟡 ovenMode {"chaleur tournante"}
- mets le four en grill → 🟡 ovenMode {grill}
- éteins le four → 🟡 stopAppliance {four}
- le four est à combien ? → 🟡 deviceStateQuery {four, temperature: true}
- mets un minuteur de 25 minutes pour le four → ✅ setTimer {number: 25, timeUnit: min, text: four}
- préviens-moi quand le four est à température → 🟡 alert {four, temperature: true}
- le four est préchauffé ? → 🟡 deviceStateQuery {four, preheat: true}
- lance le micro-ondes 2 minutes → 🟡 startAppliance {"micro-ondes", duration: 2min}
- mets le micro-ondes 1 minute → 🟡 startAppliance {"micro-ondes", duration: 1min}
- arrête le micro-ondes → 🟡 stopAppliance {"micro-ondes"}
- lance la cafetière → 🟡 startAppliance {cafetière}
- fais du café → 🟡 startAppliance {cafetière}
- mets la cafetière en route → 🟡 startAppliance {cafetière}
- prépare un café pour deux → 🟡 startAppliance {cafetière, cups: 2}
- la cafetière a fini ? → 🟡 deviceStateQuery {cafetière, done: true}
- lance la bouilloire → 🟡 startAppliance {bouilloire}
- mets l'eau à bouillir → 🟡 startAppliance {bouilloire}
- la bouilloire a fini ? → 🟡 deviceStateQuery {bouilloire, done: true}
- lance la friteuse → 🟡 startAppliance {friteuse}
- éteins la friteuse → 🟡 stopAppliance {friteuse}
- lance le robot pâtissier → 🟡 startAppliance {"robot pâtissier"}
- lance le blender → 🟡 startAppliance {blender}

### Robot aspirateur, ménage

- lance le robot aspirateur → 🟡 startAppliance {robot}
- démarre l'aspirateur robot → 🟡 startAppliance {robot}
- nettoie le salon → 🟡 vacuum {salon}
- aspire la cuisine → 🟡 vacuum {cuisine}
- passe l'aspirateur partout → 🟡 vacuum {predefinedRoom: house}
- fais le ménage → 🟡 vacuum {predefinedRoom: house}
- nettoie toute la maison → 🟡 vacuum {predefinedRoom: house}
- le robot a fini ? → 🟡 deviceStateQuery {robot, done: true}
- préviens-moi quand le robot a fini → 🟡 alert {robot, done: true}
- renvoie le robot à sa base → 🟡 vacuum {dock: true}
- le robot est bloqué → 🟡 deviceIssue {robot}
- débloque le robot → 🟡 vacuum {unblock: true}
- mets le robot en pause → 🟡 pauseAppliance {robot}
- reprends le robot → 🟡 resumeAppliance {robot}
- nettoie la chambre de Tom → 🟡 vacuum {"chambre de Tom"}
- aspire sous le canapé → 🟡 vacuum {text: "sous le canapé"}
- lance un nettoyage rapide → 🟡 vacuum {mode: rapide}
- lance un nettoyage complet → 🟡 vacuum {mode: complet}
- nettoie la cuisine et le salon → 🟡 vacuum {rooms: [cuisine, salon]}
- programme le robot tous les jours à 10h → 🟡 schedule {robot, 10:00}
- ne passe pas dans la chambre de Zoé → 🟡 vacuum {exclude: "chambre de Zoé"}
- le robot a-t-il fait le salon ? → 🟡 history {robot}
- quand le robot a-t-il tourné ? → 🟡 history {robot}
- la batterie du robot est à combien ? → 🟡 battery {robot}
- recharge le robot → 🟡 vacuum {dock: true}
- lance le nettoyage humide → 🟡 vacuum {mode: humide}
- la serpillière est installée ? → 🟡 deviceStateQuery {robot, mop: true}
- mets le mode serpillière → 🟡 vacuum {mop: true}
- enlève le mode serpillière → 🟡 vacuum {mop: false}
- éteins tous les appareils de la buanderie → 🟡 stopAppliance {buanderie, plurial}
- la machine tourne encore ? → 🟡 deviceStateQuery {machine, running: true}
- est-ce que le four est allumé ? → 🟡 deviceStateQuery {four, state: allumé}
- est-ce que la cafetière est en route ? → 🟡 deviceStateQuery {cafetière, running: true}
- mets la machine en mode éco → 🟡 applianceProgram {eco}
- mets la machine à 40° → 🟡 applianceProgram {40}
- mets la machine à froid → 🟡 applianceProgram {froid}
- lance un rinçage → 🟡 applianceProgram {rinçage}
- lance un essorage → 🟡 applianceProgram {essorage}
- lance un prélavage → 🟡 applianceProgram {prélavage}
- mets la machine en anti-froissage → 🟡 applianceProgram {"anti-froissage"}
- lance la pyrolyse du four → 🟡 applianceProgram {four, pyrolyse}
- détartre la cafetière → 🟡 applianceProgram {cafetière, détartrage}
- lance le programme de détartrage → 🟡 applianceProgram {détartrage}
- mets la hotte en marche → 🟡 turnOnDevice {fan, hotte}
- allume l'aspiration de la hotte → 🟡 turnOnDevice {fan, hotte}

### Corvées, tâches, rappels maison

- rappelle-moi de sortir les poubelles → 🟡 reminder {text: "sortir les poubelles"}
- rappelle-moi de faire les courses → 🟡 reminder {text: "faire les courses"}
- rappelle-moi d'arroser les plantes → 🟡 reminder {text: "arroser les plantes"}
- rappelle-moi d'appeler le plombier → 🟡 reminder {text: "appeler le plombier"}
- rappelle-moi de changer le filtre → 🟡 reminder {text: "changer le filtre"}
- rappelle-moi de sortir le linge → 🟡 reminder {text: "sortir le linge"}
- rappelle-moi de mettre la table → 🟡 reminder {text: "mettre la table"}
- rappelle-moi de fermer le portail → 🟡 reminder {text: "fermer le portail"}
- mets un rappel pour les poubelles demain → 🟡 reminder {text: poubelles, when: demain}
- rappelle-moi tous les mardis les poubelles → 🟡 reminder {text: poubelles, repeat: mardi}
- préviens-moi de sortir le linge dans 30 minutes → 🟡 reminder {text: linge, delay: 30min}
- c'est quoi mes tâches aujourd'hui ? → 🟡 todoList
- qu'est-ce que je dois faire ? → 🟡 todoList
- ajoute une tâche : nettoyer le garage → 🟡 todoAdd {text: "nettoyer le garage"}
- ajoute le ménage à la liste → 🟡 todoAdd {text: ménage}
- j'ai fait la vaisselle → 🟡 todoDone {text: vaisselle}
- coche les poubelles → 🟡 todoDone {text: poubelles}
- c'est fait pour le linge → 🟡 todoDone {text: linge}
- enlève la tâche du garage → 🟡 todoRemove {text: garage}
- qui doit faire le ménage ? → 🟡 todoAssign
- assigne le ménage à Tom → 🟡 todoAssign {text: ménage, user: Tom}
- on fait le ménage maintenant → 🟡 setScene {menage}
- c'est le jour du ménage → 🟡 todoList {when: today}
- rappelle-moi le ménage samedi → 🟡 reminder {text: ménage, when: samedi}
- la poubelle est sortie ? → 🟡 deviceStateQuery {text: poubelle}
- quand passe le ramassage des poubelles ? → ⚪ wasteSchedule
- c'est quelle poubelle ce soir ? → ⚪ wasteSchedule
- rappelle-moi de sortir la jaune → 🟡 reminder {text: "poubelle jaune"}
- la liste des courses est faite ? → ✅ askShoppingList
- rappelle-moi le rendez-vous de Tom → 🟡 reminder {text: "rendez-vous de Tom"}
- préviens-moi quand il faut partir → 🟡 reminder {text: partir}
- il est l'heure de partir à l'école → 🟡 reminder {text: école}
- préviens-moi 10 minutes avant de partir → 🟡 reminder {delay: 10min}
- combien de temps pour arriver ? → ⚪ travelTime
- je suis en retard → 🟡 reminder {late: true}
- préviens-moi de prendre mon parapluie → 🟡 reminder {text: parapluie}
- note de racheter du dentifrice → 🟡 todoAdd {text: dentifrice}
- note : appeler la banque → 🟡 todoAdd {text: "appeler la banque"}
- fais-moi penser à éteindre la lumière → 🟡 reminder {text: "éteindre la lumière"}
- rappelle-moi de ranger le salon → 🟡 reminder {text: "ranger le salon"}
- rappelle-moi la réunion de 15h → 🟡 reminder {text: réunion, time: 15:00}
- mets un rappel pour l'anniversaire de Marc → 🟡 reminder {text: "anniversaire de Marc"}
- c'est bientôt l'anniversaire de quelqu'un ? → 🟡 birthdays
- quand est l'anniversaire de Zoé ? → 🟡 birthdays {user: Zoé}
- préviens-moi une semaine avant → 🟡 reminder {lead: 1w}

---

# Bloc C — Info & média

## 15. Heure, date, agenda, calendrier

> Matrice : heure/date × fêtes/countdown × agenda/rendez-vous × chrono. Cible ≈ 170.

### Heure & date

- quelle heure est-il ? → ✅ askTime
- il est quelle heure ? → ✅ askTime
- c'est quelle heure ? → ✅ askTime
- quelle heure il est ? → ✅ askTime
- donne-moi l'heure → ✅ askTime
- dis-moi l'heure → ✅ askTime
- il est quelle heure maintenant ? → ✅ askTime
- l'heure s'il te plaît → ✅ askTime
- quelle heure est-il à Paris ? → 🟡 askTime {place: Paris}
- quelle heure est-il à New York ? → 🟡 askTime {place: "New York"}
- il est quelle heure au Canada ? → 🟡 askTime {place: Canada}
- quelle heure à Tokyo ? → 🟡 askTime {place: Tokyo}
- il est tard ? → 🟡 askTime {relative: true}
- il reste combien de temps avant minuit ? → 🟡 askTime {until: minuit}
- quel jour on est ? → ✅ askDate
- quelle date sommes-nous ? → ✅ askDate
- on est quel jour ? → ✅ askDate
- c'est quel jour ? → ✅ askDate
- on est le combien ? → ✅ askDate
- quelle est la date d'aujourd'hui ? → ✅ askDate
- c'est quoi la date ? → ✅ askDate
- on est en quelle semaine ? → 🟡 askDate {week: true}
- quel mois on est ? → 🟡 askDate {month: true}
- on est en quelle année ? → 🟡 askDate {year: true}
- c'est le combien aujourd'hui ? → ✅ askDate
- on est quel jour de la semaine ? → ✅ askDate
- c'est quel jour demain ? → 🟡 askDate {when: demain}
- c'était quel jour hier ? → 🟡 askDate {when: hier}
- on est le week-end ? → 🟡 askDate {weekend: true}
- c'est férié aujourd'hui ? → 🟡 holiday
- c'est un jour férié ? → 🟡 holiday
- quand tombe Pâques ? → 🟡 holiday {easter: true}
- c'est quand les vacances scolaires ? → 🟡 holidays {school: true}
- combien de jours avant Noël ? → 🟡 countdown {noel}
- dans combien de jours c'est l'anniversaire de Tom ? → 🟡 countdown {birthday: Tom}
- on est combien de jours avant le week-end ? → 🟡 countdown {weekend}
- il reste combien de temps avant les vacances ? → 🟡 countdown {vacances}
- c'est bientôt le printemps ? → 🟡 season
- quelle saison on est ? → 🟡 season
- il est minuit ? → 🟡 askTime {midnight: true}
- il est midi ? → 🟡 askTime {noon: true}
- il est déjà 8h ? → 🟡 askTime
- il est quelle heure, je suis en retard ? → 🟡 askTime
- donne-moi l'heure exacte → ✅ askTime
- le soleil se lève à quelle heure ? → 🟡 sun {rise: true}
- le soleil se couche à quelle heure ? → 🟡 sun {set: true}
- combien d'heures de jour aujourd'hui ? → 🟡 sun {duration: true}
- il fait nuit à quelle heure ? → 🟡 sun {set: true}
- à quelle heure il fait jour ? → 🟡 sun {rise: true}
- combien de temps il reste de jour ? → 🟡 sun {remaining: true}
- mets-moi un compte à rebours de 10 minutes → ✅ setTimer {number: 10, timeUnit: min}
- lance un chronomètre → 🟡 stopwatch {start: true}
- démarre le chrono → 🟡 stopwatch {start: true}
- arrête le chrono → 🟡 stopwatch {stop: true}
- remets le chrono à zéro → 🟡 stopwatch {reset: true}
- combien de temps s'est écoulé ? → 🟡 stopwatch {read: true}

### Agenda & rendez-vous

- c'est quoi mes rendez-vous aujourd'hui ? → 🟡 agenda {when: today}
- qu'est-ce que j'ai aujourd'hui ? → 🟡 agenda {when: today}
- mon agenda du jour → 🟡 agenda {when: today}
- qu'est-ce que j'ai ce matin ? → 🟡 agenda {when: matin}
- qu'est-ce que j'ai cet après-midi ? → 🟡 agenda {when: "après-midi"}
- qu'est-ce que j'ai ce soir ? → 🟡 agenda {when: soir}
- qu'est-ce que j'ai demain ? → 🟡 agenda {when: demain}
- mon planning de demain → 🟡 agenda {when: demain}
- qu'est-ce que j'ai cette semaine ? → 🟡 agenda {when: semaine}
- mon agenda de la semaine → 🟡 agenda {when: semaine}
- qu'est-ce qui est prévu samedi ? → 🟡 agenda {when: samedi}
- c'est quand mon rendez-vous chez le dentiste ? → 🟡 agenda {query: dentiste}
- quand est la réunion ? → 🟡 agenda {query: réunion}
- à quelle heure est mon rendez-vous ? → 🟡 agenda {next: true}
- c'est quoi mon prochain rendez-vous ? → 🟡 agenda {next: true}
- mon prochain rendez-vous ? → 🟡 agenda {next: true}
- quand est-ce que je suis libre ? → 🟡 agenda {free: true}
- est-ce que je suis libre demain à 15h ? → 🟡 agenda {free: true, when: "demain 15h"}
- j'ai quelque chose demain ? → 🟡 agenda {when: demain}
- je suis occupé ce soir ? → 🟡 agenda {when: soir}
- ajoute un rendez-vous chez le médecin demain à 10h → 🟡 calendarAdd {title: médecin, when: "demain 10h"}
- note un rendez-vous jeudi à 14h → 🟡 calendarAdd {when: "jeudi 14h"}
- ajoute « école de Zoé » vendredi à 8h30 → 🟡 calendarAdd {title: "école de Zoé", when: "vendredi 8h30"}
- crée un rendez-vous demain midi → 🟡 calendarAdd {when: "demain midi"}
- planifie un déjeuner mardi à 12h30 → 🟡 calendarAdd {title: déjeuner, when: "mardi 12h30"}
- ajoute la réunion à mon agenda → 🟡 calendarAdd {title: réunion}
- annule mon rendez-vous de demain → 🟡 calendarRemove {when: demain}
- supprime le rendez-vous de 15h → 🟡 calendarRemove {time: 15:00}
- décale mon rendez-vous d'une heure → 🟡 calendarMove {shift: 1h}
- déplace le rendez-vous à 16h → 🟡 calendarMove {time: 16:00}
- change l'heure du rendez-vous → 🟡 calendarMove
- rappelle-moi le rendez-vous → 🟡 reminder {event: true}
- préviens-moi 30 minutes avant → 🟡 reminder {event: true, lead: 30min}
- préviens-moi une heure avant mon rendez-vous → 🟡 reminder {event: true, lead: 1h}
- c'est quoi les rendez-vous de Tom ? → 🟡 agenda {user: Tom}
- l'agenda de Léa → 🟡 agenda {user: Léa}
- qu'est-ce que Marc a aujourd'hui ? → 🟡 agenda {user: Marc}
- c'est quand la réunion de parents ? → 🟡 agenda {query: "réunion de parents"}
- quand sont les vacances ? → 🟡 agenda {query: vacances}
- c'est quand l'anniversaire de Marc ? → 🟡 birthdays {user: Marc}
- quand est-ce qu'on part en vacances ? → 🟡 agenda {query: vacances}
- qu'est-ce qu'il y a de prévu ce week-end ? → 🟡 agenda {when: weekend}
- on a quelque chose dimanche ? → 🟡 agenda {when: dimanche}
- ajoute l'anniversaire de Zoé au calendrier → 🟡 calendarAdd {title: "anniversaire de Zoé"}
- note que Tom a piscine mercredi → 🟡 calendarAdd {title: piscine, user: Tom, when: mercredi}
- rappelle-moi d'acheter un cadeau → 🟡 reminder {text: "acheter un cadeau"}
- envoie une invitation à Marc → ⚪ calendarInvite {to: Marc}
- accepte l'invitation → ⚪ calendarInvite {accept: true}
- refuse l'invitation → ⚪ calendarInvite {decline: true}
- c'est qui qui a organisé la réunion ? → 🟡 agenda {detail: organizer}
- où est le rendez-vous ? → 🟡 agenda {detail: location}
- rappelle-moi l'adresse du rendez-vous → 🟡 agenda {detail: address}
- envoie-moi le lien de la réunion → ⚪ calendarInvite {link: true}
- partage mon agenda avec Marc → ⚪ calendarShare {with: Marc}
- bloque 2 heures pour travailler → 🟡 calendarAdd {title: travail, duration: 2h}
- trouve-moi un créneau libre demain → 🟡 agenda {free: true, when: demain}

### Fêtes, anniversaires, chrono

- c'est quand mon anniversaire ? → 🟡 birthdays {user: self}
- quel âge a Tom ? → 🟡 birthdays {user: Tom}
- quand est-ce qu'on fête Noël ? → 🟡 holiday {noel}
- c'est quoi la fête du jour ? → 🟡 holiday
- on est le 1er mai ? → 🟡 holiday
- c'est quand la fête des mères ? → 🟡 holiday {"fête des mères"}
- c'est quand la fête des pères ? → 🟡 holiday {"fête des pères"}
- quand est la saint Valentin ? → 🟡 holiday {"saint Valentin"}
- c'est bientôt Halloween ? → 🟡 holiday {halloween}
- combien de jours avant les vacances d'été ? → 🟡 countdown {"vacances d'été"}
- il reste combien de jours d'école ? → 🟡 countdown {école}
- quand commencent les vacances ? → 🟡 holidays
- quand finissent les vacances ? → 🟡 holidays
- c'est quand la rentrée ? → 🟡 holidays {rentree: true}
- on change d'heure cette nuit ? → 🟡 dstChange
- on est en heure d'été ou d'hiver ? → 🟡 dstChange
- il faut avancer les pendules ? → 🟡 dstChange
- mets l'horloge à l'heure → 🟡 clockSync
- combien de temps il reste ? → ✅ askTimers
- il reste combien de temps ? → ✅ askTimers
- où en est le minuteur ? → ✅ askTimers
- c'est bientôt fini ? → ✅ askTimers
- combien de minutes sur le minuteur ? → ✅ askTimers

## 16. Météo, alertes, pollution

> Matrice : météo du jour × prévisions × conseils × alertes × automatisations météo.
> Cible ≈ 130.

### Météo du jour & prévisions

- quel temps fait-il ? → ✅ askWeather
- il fait quel temps ? → ✅ askWeather
- quelle est la météo ? → ✅ askWeather
- la météo s'il te plaît → ✅ askWeather
- c'est quoi la météo aujourd'hui ? → ✅ askWeather
- il fait beau ? → ✅ askWeather
- il fait mauvais ? → ✅ askWeather
- est-ce qu'il pleut ? → ✅ askWeather
- est-ce qu'il va pleuvoir ? → ✅ askWeather
- il pleut dehors ? → ✅ askWeather
- il fait combien dehors ? → ✅ askWeather
- quelle est la température extérieure ? → ✅ askWeather
- il fait chaud ? → ✅ askWeather
- il fait froid ? → ✅ askWeather
- il y a du vent ? → ✅ askWeather
- il y a des nuages ? → ✅ askWeather
- il fait soleil ? → ✅ askWeather
- est-ce qu'il y a du brouillard ? → ✅ askWeather
- il neige ? → 🟡 weather {snow: true}
- est-ce qu'il va neiger ? → 🟡 weather {forecast: snow}
- il y a de l'orage ? → 🟡 weather {storm: true}
- quelle est la météo de demain ? → 🟡 weather {when: demain}
- il va faire beau demain ? → 🟡 weather {when: demain}
- quel temps demain ? → 🟡 weather {when: demain}
- la météo de la semaine → 🟡 weather {when: semaine}
- quel temps ce week-end ? → 🟡 weather {when: weekend}
- il va pleuvoir ce week-end ? → 🟡 weather {when: weekend}
- il va faire beau ce week-end ? → 🟡 weather {when: weekend}
- quel temps à Paris ? → 🟡 weather {place: Paris}
- quel temps à la montagne ? → 🟡 weather {place: montagne}
- quel temps à la plage ? → 🟡 weather {place: plage}
- est-ce qu'il pleut à Lyon ? → 🟡 weather {place: Lyon}
- je prends un parapluie ? → 🟡 weather {advice: parapluie}
- je mets un manteau ? → 🟡 weather {advice: manteau}
- je peux étendre le linge dehors ? → 🟡 weather {advice: linge}
- est-ce que je peux sortir ? → 🟡 weather {advice: sortir}
- il faut sortir le chien maintenant ? → 🟡 weather {advice: chien}
- je peux laisser les fenêtres ouvertes ? → 🟡 weather {advice: fenetres}
- il y a du verglas ? → 🟡 weather {ice: true}
- les routes sont praticables ? → ⚪ weather {roads: true}
- est-ce qu'il y a une alerte météo ? → 🟡 weather {alert: true}
- alerte vent ? → 🟡 weather {alert: vent}
- alerte canicule ? → 🟡 weather {alert: canicule}
- alerte neige ? → 🟡 weather {alert: neige}
- est-ce qu'il y a des orages prévus ? → 🟡 weather {storm: true, forecast: true}
- il fait quel temps pour le barbecue ? → 🟡 weather {advice: barbecue}
- la météo du soir ? → 🟡 weather {when: soir}
- quelle est la qualité de l'air ? → ⚪ airQuality
- l'air est-il pollué ? → ⚪ airQuality
- il y a du pollen ? → ⚪ pollen
- je peux aérer ? → ⚪ airQuality {advice: aerer}
- quelle est la pression atmosphérique ? → 🟡 weather {pressure: true}
- quel est l'indice UV ? → ⚪ uv
- il faut de la crème solaire ? → ⚪ uv {advice: true}
- à quelle heure il fait le plus chaud ? → 🟡 weather {when: hottest}
- il va geler cette nuit ? → 🟡 weather {forecast: frost}
- quelle est la vitesse du vent ? → ✅ askWeather
- dans quelle direction vient le vent ? → 🟡 weather {windDirection: true}
- il fait humide dehors ? → 🟡 weather {humidity: true}

### Prévisions fines, historique, automatisations météo

- il va faire beau cette semaine ? → 🟡 weather {when: semaine}
- quand est-ce qu'il va pleuvoir ? → 🟡 weather {forecast: rain, when: true}
- quand est-ce qu'il va faire beau ? → 🟡 weather {forecast: sun, when: true}
- il va pleuvoir dans la journée ? → 🟡 weather {forecast: rain, today: true}
- la pluie va durer ? → 🟡 weather {forecast: rain, duration: true}
- il y aura du vent demain ? → 🟡 weather {forecast: wind, when: demain}
- la température va monter ? → 🟡 weather {forecast: temperature, trend: up}
- la température va baisser ? → 🟡 weather {forecast: temperature, trend: down}
- est-ce qu'on peut sortir ce week-end ? → 🟡 weather {when: weekend}
- est-ce qu'on peut aller au parc ? → 🟡 weather {advice: parc}
- est-ce qu'on peut faire un pique-nique ? → 🟡 weather {advice: pique-nique}
- je peux sortir le linge ? → 🟡 weather {advice: linge}
- je peux arroser le jardin ? → 🟡 weather {advice: arrosage}
- est-ce qu'il va pleuvoir sur le potager ? → 🟡 weather {place: potager}
- il a plu cette nuit ? → 🟡 history {rain, when: nuit}
- combien il est tombé de pluie ? → 🟡 weather {rain: amount}
- il a gelé cette nuit ? → 🟡 history {frost, when: nuit}
- quelle est la température minimale cette nuit ? → 🟡 weather {forecast: min, when: nuit}
- quelle est la température maximale demain ? → 🟡 weather {forecast: max, when: demain}
- il fait plus chaud qu'hier ? → 🟡 weather {compare: hier}
- il fait plus froid que la semaine dernière ? → 🟡 weather {compare: semaine}
- c'est normal ce temps ? → ⚪ weather {compare: normal}
- la météo est fiable ? → ⚪ weather
- mets la météo sur l'écran → 🟡 display {weather}
- affiche la météo sur l'écho → 🟡 display {weather}
- mets la météo du jour sur la cuisine → 🟡 display {weather, cuisine}
- préviens-moi s'il va pleuvoir → 🟡 alert {rain: true}
- préviens-moi avant la pluie → 🟡 alert {rain: true, lead: true}
- préviens-moi s'il y a du vent fort → 🟡 alert {wind: strong}
- préviens-moi s'il gèle → 🟡 alert {frost: true}
- préviens-moi s'il y a une alerte → 🟡 alert {weather: true}
- préviens-moi quand il fait beau → 🟡 alert {weather: sun}
- mets l'arrosage en pause s'il pleut → 🟡 automation {rain: pause-irrigation}
- ferme les volets s'il y a du soleil → 🟡 automation {sun: close-shutter}
- ouvre les volets quand il fait jour → 🟡 automation {sun: open-shutter}
- allume le chauffage s'il fait moins de 15 → 🟡 automation {temperature: heat}
- éteins la clim s'il fait moins de 22 → 🟡 automation {temperature: ac-off}

## 17. Musique, radio, podcasts, livres audio

> Matrice : demandes vagues × genres × playlists × radio × podcasts × livres × sons.
> Cible ≈ 120.

### Musique : demandes & genres

- mets de la musique → ✅ playMusic
- joue de la musique → ✅ playMusic
- mets un peu de musique → ✅ playMusic
- mets quelque chose → ✅ playMusic
- mets un truc à écouter → ✅ playMusic
- mets de l'ambiance → ✅ playMusic {text: ambiance}
- mets un fond musical → ✅ playMusic {text: "fond musical"}
- mets de la musique douce → ✅ playMusic {text: "musique douce"}
- mets de la musique calme → ✅ playMusic {text: calme}
- mets de la musique qui bouge → ✅ playMusic {text: "musique entraînante"}
- mets de la musique triste → ✅ playMusic {text: triste}
- mets de la musique joyeuse → ✅ playMusic {text: joyeuse}
- mets quelque chose de gai → ✅ playMusic {text: gai}
- mets de la musique des années 80 → ✅ playMusic {text: "années 80"}
- mets de la musique française → ✅ playMusic {text: "musique française"}
- mets du jazz → ✅ playMusic {text: jazz}
- mets de la soul → ✅ playMusic {text: soul}
- mets du funk → ✅ playMusic {text: funk}
- mets du blues → ✅ playMusic {text: blues}
- mets de la country → ✅ playMusic {text: country}
- mets de l'électro → ✅ playMusic {text: électro}
- mets du rock → ✅ playMusic {text: rock}
- mets du métal → ✅ playMusic {text: métal}
- mets du classique → ✅ playMusic {text: classique}
- mets de l'opéra → ✅ playMusic {text: opéra}
- mets de la musique de film → ✅ playMusic {text: "musique de film"}
- mets de la musique celtique → ✅ playMusic {text: celtique}
- mets de la bossa nova → ✅ playMusic {text: "bossa nova"}
- mets du reggaeton → ✅ playMusic {text: reggaeton}
- mets du latino → ✅ playMusic {text: latino}
- mets de la musique africaine → ✅ playMusic {text: africaine}
- mets quelque chose de nouveau → 🟡 playMusic {text: nouveautés}
- mets-moi une découverte → 🟡 playMusic {discovery: true}
- mets les hits du moment → 🟡 playMusic {text: "hits du moment"}
- mets du top 50 → 🟡 playMusic {text: "top 50"}
- mets ma playlist préférée → ✅ playMusic {text: "playlist préférée"}
- mets ma playlist de sport → ✅ playMusic {text: "playlist sport"}
- mets la playlist pour dormir → ✅ playMusic {text: "playlist sommeil"}
- mets la playlist pour la route → ✅ playMusic {text: "playlist route"}
- mets les chansons que j'aime → 🟡 playMusic {favorites: true}
- mets le dernier album de cet artiste → 🟡 playMusic {artist: current, latest: true}
- mets un artiste au hasard → 🟡 playMusic {random: true}
- mets une chanson au hasard → 🟡 playMusic {shuffle: true}
- mets de la musique pour les enfants → ✅ playMusic {text: enfants}
- mets les comptines → ✅ playMusic {text: comptines}
- mets la chanson de Zoé → 🟡 playMusic {user: Zoé}
- mets la musique de Tom → 🟡 playMusic {user: Tom}
- mets de la musique douce pour la sieste → ✅ playMusic {text: "musique sieste"}
- mets la même playlist qu'hier → 🟡 playMusic {last: true}
- mets ce qu'on écoutait hier → 🟡 playMusic {last: true}
- remets la musique de ce matin → 🟡 playMusic {last: true}
- mets la chanson qu'on avait à la radio → 🟡 musicIdentify {radio: true}
- trouve-moi une chanson qui ressemble → 🟡 musicSimilar
- mets plus de musique comme ça → 🟡 musicSimilar

### Radio, podcasts, livres audio, sons

- mets la radio → ⚪ radio
- allume la radio → ⚪ radio
- mets une station de radio → ⚪ radio
- mets RTL → ⚪ radio {station: RTL}
- mets NRJ → ⚪ radio {station: NRJ}
- mets Skyrock → ⚪ radio {station: Skyrock}
- mets Fun Radio → ⚪ radio {station: "Fun Radio"}
- mets Chérie FM → ⚪ radio {station: "Chérie FM"}
- mets la radio du matin → ⚪ radio {when: matin}
- mets la radio dans la cuisine → ⚪ radio {cuisine}
- baisse la radio → ⚪ radio {volume: down}
- monte la radio → ⚪ radio {volume: up}
- coupe la radio → ⚪ radio {off: true}
- change de station → ⚪ radio {next: true}
- mets une autre station → ⚪ radio {next: true}
- quelle station c'est ? → ⚪ radio {identify: true}
- mets un podcast → ⚪ podcast
- joue le dernier épisode de mon podcast → ⚪ podcast {latest: true}
- mets le podcast des Grosses Têtes → ⚪ podcast {query: "Grosses Têtes"}
- reprends le podcast là où j'en étais → ⚪ podcast {resume: true}
- avance de 5 minutes dans le podcast → ⚪ podcast {seek: +5min}
- mets le podcast en pause → ⚪ podcast {pause: true}
- mets le podcast en vitesse 1,5 → ⚪ podcast {speed: 1.5}
- mets un livre audio → ⚪ audiobook
- reprends mon livre audio → ⚪ audiobook {resume: true}
- mets le chapitre suivant → ⚪ audiobook {next: true}
- où j'en suis dans mon livre ? → ⚪ audiobook {position: true}
- mets une histoire pour Zoé → ⚪ audiobook {for: Zoé}
- mets les histoires du soir → ⚪ audiobook {text: "histoires du soir"}
- mets une histoire courte → ⚪ audiobook {short: true}
- mets un conte → ⚪ audiobook {text: conte}
- mets une histoire de princesse → ⚪ audiobook {text: princesse}
- mets une histoire de pirates → ⚪ audiobook {text: pirates}
- mets une berceuse → ✅ playMusic {text: berceuse}
- mets des bruits blancs → 🟡 playMusic {text: "bruit blanc"}
- mets de la pluie pour dormir → 🟡 playMusic {text: pluie}
- mets des sons de la nature → 🟡 playMusic {text: nature}
- mets un son d'ambiance → 🟡 playMusic {text: "son d'ambiance"}
- mets de la musique relaxante → ✅ playMusic {text: relaxante}
- mets de la méditation guidée → ⚪ meditation

## 18. Actualités, sport, streaming

> Matrice : infos × sport × cinéma/streaming. Cible ≈ 120.

### Infos & actualités

- mets les infos → 🟡 news
- mets le journal → 🟡 news
- lis-moi les actualités → 🟡 news
- lis-moi les gros titres → 🟡 news
- quelles sont les nouvelles ? → 🟡 news
- quoi de neuf ? → 🟡 news
- donne-moi les titres du jour → 🟡 news
- résume l'actualité → 🟡 news
- mets les infos du matin → 🟡 news {when: matin}
- mets les infos du soir → 🟡 news {when: soir}
- mets la revue de presse → 🟡 news {type: presse}
- mets les infos de la radio → 🟡 news {source: radio}
- mets les infos de France Info → 🟡 news {source: "France Info"}
- qu'est-ce qui s'est passé aujourd'hui ? → 🟡 news {when: today}
- qu'est-ce qui s'est passé dans le monde ? → 🟡 news {scope: monde}
- qu'est-ce qui s'est passé en France ? → 🟡 news {scope: France}
- les infos locales → 🟡 news {scope: local}
- les infos de ma ville → 🟡 news {scope: local}
- mets la météo après les infos → 🟡 news {then: weather}
- mets les infos et la météo → 🟡 news {then: weather}
- c'est quoi la une aujourd'hui ? → 🟡 news {headline: true}
- les titres de la presse → 🟡 news {type: presse}
- lis-moi le journal de 8h → 🟡 news {when: "8h"}
- mets le journal de 20h → 🟡 news {when: "20h"}
- résume-moi la journée → 🟡 news {summary: true}
- mets les infos en bref → 🟡 news {brief: true}
- seulement les infos importantes → 🟡 news {important: true}
- pas les infos people → 🟡 news {exclude: people}
- parle-moi de politique → 🟡 news {topic: politique}
- parle-moi d'économie → 🟡 news {topic: économie}
- les infos tech → 🟡 news {topic: tech}
- les infos science → 🟡 news {topic: science}
- les infos culture → 🟡 news {topic: culture}
- les infos sport → 🟡 news {topic: sport}
- c'est quoi les dernières nouvelles ? → 🟡 news
- tiens-moi au courant des infos → 🟡 news {subscribe: true}
- préviens-moi des infos importantes → 🟡 alert {news: important}
- mets les infos tous les matins → 🟡 schedule {news, matin}
- arrête les infos → 🟡 stopNews
- baisse le volume des infos → 🟡 volumeDown {news: true}
- mets plus fort les infos → 🟡 volumeUp {news: true}
- reprends les infos → 🟡 news {resume: true}
- passe à l'info suivante → 🟡 news {next: true}
- reviens en arrière → 🟡 news {prev: true}

### Sport, bourse, cinéma, streaming

- c'est quoi le score ? → 🟡 sport {score: true}
- quel est le score du match ? → 🟡 sport {score: true}
- qui a gagné ? → 🟡 sport {result: true}
- c'est quoi le résultat du match ? → 🟡 sport {result: true}
- quand joue l'équipe de France ? → 🟡 sport {team: "équipe de France", schedule: true}
- il y a un match ce soir ? → 🟡 sport {when: soir}
- c'est quoi le classement ? → 🟡 sport {ranking: true}
- comment s'est passé le match ? → 🟡 sport {summary: true}
- mets le match → 🟡 sport {watch: true}
- mets la radio du match → ⚪ radio {sport: true}
- préviens-moi du coup d'envoi → 🟡 alert {sport: kickoff}
- mets le Tour de France → 🟡 sport {event: "Tour de France"}
- c'est quoi les résultats du tennis ? → 🟡 sport {tennis: true}
- c'est quoi les résultats du rugby ? → 🟡 sport {rugby: true}
- mets Roland-Garros → 🟡 sport {event: "Roland-Garros"}
- c'est quoi le score des Bleus ? → 🟡 sport {team: Bleus}
- mets le classement de la Ligue 1 → 🟡 sport {league: "Ligue 1"}
- c'est quand les Jeux Olympiques ? → 🟡 sport {event: JO}
- quel est le cours de l'action ? → ⚪ stocks
- c'est quoi la bourse aujourd'hui ? → ⚪ stocks
- combien vaut le CAC 40 ? → ⚪ stocks {index: "CAC 40"}
- le bitcoin est à combien ? → ⚪ crypto
- le dollar est à combien ? → ⚪ currency
- c'est quoi le taux de change ? → ⚪ currency
- y a quoi au cinéma ce soir ? → ⚪ cinema {when: soir}
- quels films passent au cinéma ? → ⚪ cinema
- à quelle heure passe le film ? → ⚪ cinema {schedule: true}
- réserve des places de cinéma → ⚪ cinema {book: true}
- qu'est-ce qu'il y a sur Netflix ? → 🟡 streaming {service: Netflix}
- montre-moi les nouveautés sur Netflix → 🟡 streaming {service: Netflix, new: true}
- mets un film sur Netflix → 🟡 streaming {service: Netflix}
- mets une série → 🟡 streaming {type: série}
- reprends la série où j'en étais → 🟡 streaming {resume: true}
- cherche un film drôle → 🟡 streaming {genre: comédie}
- cherche un film d'action → 🟡 streaming {genre: action}
- cherche un film pour les enfants → 🟡 streaming {for: enfants}
- mets un documentaire → 🟡 streaming {type: documentaire}
- mets un film français → 🟡 streaming {lang: fr}
- mets la bande-annonce → 🟡 streaming {trailer: true}
- c'est quoi ce film ? → 🟡 streaming {identify: true}
- qui joue dans ce film ? → 🟡 streaming {cast: true}
- c'est quoi la note du film ? → 🟡 streaming {rating: true}
- mets un film bien noté → 🟡 streaming {rating: high}
- mets un film court → 🟡 streaming {duration: short}
- mets une comédie → 🟡 streaming {genre: comédie}
- mets une série policière → 🟡 streaming {genre: policier}
- mets un dessin animé → 🟡 streaming {genre: animation}
- combien de temps dure le film ? → 🟡 streaming {duration: true}
- mets la suite → 🟡 streaming {next: true}
- arrête la série → 🟡 streaming {stop: true}
- reprends l'épisode → 🟡 streaming {resume: true}
- mets l'épisode suivant → 🟡 streaming {next: true}

## 19. Questions, calculs, écriture

> Matrice : culture générale × recettes/astuces × maths/conversions × langue/écriture.
> Cible ≈ 140.

### Culture, cuisine, astuces

- c'est quoi la capitale de la France ? → ⚪ knowledge
- qui a écrit les Misérables ? → ⚪ knowledge
- quelle est la hauteur de la tour Eiffel ? → ⚪ knowledge
- c'est quoi la recette de la béchamel ? → 🟡 cooking {béchamel}
- c'est quoi un hypoténuse ? → ⚪ knowledge
- combien de jours dans une année ? → ⚪ knowledge
- c'est quoi la planète la plus proche du soleil ? → ⚪ knowledge
- qui est le président de la France ? → ⚪ knowledge
- c'est quoi le plus haut sommet du monde ? → ⚪ knowledge
- combien d'habitants en France ? → ⚪ knowledge
- pourquoi le ciel est bleu ? → ⚪ knowledge
- comment fonctionne un four à micro-ondes ? → ⚪ knowledge
- qui a inventé l'électricité ? → ⚪ knowledge
- c'est quoi une éclipse ? → ⚪ knowledge
- quand a été construit Notre-Dame ? → ⚪ knowledge
- c'est quoi la photosynthèse ? → ⚪ knowledge
- combien de pays en Europe ? → ⚪ knowledge
- c'est quoi le réchauffement climatique ? → ⚪ knowledge
- comment on fabrique du pain ? → ⚪ knowledge
- c'est quoi la différence entre un virus et une bactérie ? → ⚪ knowledge
- qui a gagné la Coupe du monde 1998 ? → ⚪ knowledge
- c'est quoi la recette des crêpes ? → 🟡 cooking {crêpes}
- combien de temps on cuit un œuf dur ? → 🟡 cooking {"œuf dur"}
- quelle est la température du four pour un gâteau ? → 🟡 cooking {gâteau}
- c'est quoi la cuisson à la vapeur ? → 🟡 cooking {vapeur}
- comment on décongèle un poulet ? → 🟡 cooking {poulet}
- combien de calories dans une pomme ? → ⚪ nutrition {pomme}
- c'est quoi un aliment riche en fer ? → ⚪ nutrition
- c'est bon pour la santé ? → ⚪ nutrition
- combien de sucre dans un soda ? → ⚪ nutrition
- c'est quoi le gluten ? → ⚪ nutrition
- quel vin avec le poisson ? → ⚪ wine
- c'est quoi un bon resto près d'ici ? → ⚪ places
- quel est le meilleur moment pour planter des tomates ? → ⚪ garden
- comment on taille un rosier ? → ⚪ garden
- quand faut-il tailler la haie ? → ⚪ garden
- comment on enlève une tache de vin ? → ⚪ tips
- comment on détartre une bouilloire ? → ⚪ tips
- comment on répare une fuite ? → ⚪ tips
- c'est quoi l'astuce pour les moustiques ? → ⚪ tips
- comment on enlève l'odeur de peinture ? → ⚪ tips
- comment on fait pour économiser l'énergie ? → ⚪ tips
- c'est quoi le meilleur moyen d'économiser l'eau ? → ⚪ tips
- comment on range un câble ? → ⚪ tips

### Maths, conversions, langue, écriture

- combien font 15 plus 27 ? → ⚪ math
- combien font 100 divisé par 4 ? → ⚪ math
- calcule 2 puissance 10 → ⚪ math
- combien fait 20% de 150 ? → ⚪ math
- la racine carrée de 144 → ⚪ math
- combien de minutes dans 3 heures ? → ⚪ math
- convertis 5 kilomètres en miles → ⚪ convert
- 10 livres en kilos → ⚪ convert
- 180 degrés en Fahrenheit → ⚪ convert
- 2 litres en millilitres → ⚪ convert
- 1 mètre en pieds → ⚪ convert
- 250 grammes en onces → ⚪ convert
- 100 dollars en euros → ⚪ convert
- 1 gigaoctet en mégaoctets → ⚪ convert
- 3 pieds en centimètres → ⚪ convert
- convertis 90 minutes en heures → ⚪ convert
- 1 tasse en millilitres → 🟡 cooking {convert: tasse}
- 1 cuillère à soupe en grammes → 🟡 cooking {convert: cuillère}
- combien de grammes dans une livre ? → ⚪ convert
- c'est quoi le mot pour ça en anglais ? → ⚪ translate
- traduis « bonjour » en espagnol → ⚪ translate
- comment on dit « merci » en italien ? → ⚪ translate
- traduis cette phrase en allemand → ⚪ translate
- c'est quoi la traduction de « love » ? → ⚪ translate
- comment s'écrit « nécessaire » ? → ⚪ spell
- ça s'écrit comment ? → ⚪ spell
- épelle « anniversaire » → ⚪ spell
- c'est quoi un synonyme de « content » ? → ⚪ dictionary
- c'est quoi le contraire de « chaud » ? → ⚪ dictionary
- définis « entropie » → ⚪ dictionary
- c'est quoi la définition de « procrastiner » ? → ⚪ dictionary
- ça veut dire quoi « ubiquité » ? → ⚪ dictionary
- c'est quoi le pluriel de « cheval » ? → ⚪ dictionary
- c'est quoi le féminin de « acteur » ? → ⚪ dictionary
- combien de lettres dans « anticonstitutionnellement » ? → ⚪ wordplay
- c'est quoi un mot qui rime avec « maison » ? → ⚪ wordplay
- trouve-moi une rime → ⚪ wordplay
- c'est quoi un palindrome ? → ⚪ dictionary
- donne-moi un exemple d'allitération → ⚪ dictionary
- c'est quoi la différence entre « ce » et « se » ? → ⚪ dictionary
- corrige ma phrase → ⚪ writing
- reformule ce que je viens de dire → ⚪ writing
- écris un message d'anniversaire → ⚪ writing
- écris un texto pour prévenir que je suis en retard → ⚪ writing
- rédige un mot pour l'école → ⚪ writing
- résume ce texte → ⚪ writing
- écris un email → ⚪ writing
- corrige les fautes → ⚪ writing
- mets ça au propre → ⚪ writing

## 20. Histoires, blagues, jeux, devoirs

> Matrice : histoires × blagues/devinettes × jeux/quiz × apprentissage/devoirs.
> Cible ≈ 90.

### Histoires, blagues, devinettes

- raconte-moi une histoire → ⚪ story
- raconte une histoire à Zoé → ⚪ story {for: Zoé}
- raconte une histoire de dragon → ⚪ story {theme: dragon}
- raconte une histoire de chevaliers → ⚪ story {theme: chevaliers}
- raconte une histoire courte → ⚪ story {short: true}
- raconte une histoire drôle → ⚪ story {funny: true}
- raconte une histoire pour dormir → ⚪ story {bedtime: true}
- raconte une histoire avec Pixel → ⚪ story {character: Pixel}
- raconte une histoire où Zoé est une princesse → ⚪ story {hero: Zoé}
- invente une histoire → ⚪ story
- continue l'histoire → ⚪ story {continue: true}
- raconte la suite → ⚪ story {continue: true}
- une autre histoire → ⚪ story {next: true}
- raconte-moi une blague → ⚪ joke
- une blague drôle → ⚪ joke
- fais-moi rire → ⚪ joke
- une devinette → ⚪ riddle
- pose-moi une devinette → ⚪ riddle
- c'est quoi la réponse à la devinette ? → ⚪ riddle {answer: true}
- raconte une blague de Papa → ⚪ joke {type: papa}
- raconte une blague de Toto → ⚪ joke {type: toto}
- une blague sur les chats → ⚪ joke {topic: chats}
- une blague pour les enfants → ⚪ joke {for: enfants}
- c'est quoi ton meilleur jeu de mots ? → ⚪ wordplay
- chante une chanson → ⚪ song
- chante une comptine → ⚪ song {type: comptine}
- chante une chanson de Noël → ⚪ song {type: noel}
- récite une poésie → ⚪ poem
- récite une fable de La Fontaine → ⚪ poem {fable: true}
- dis-moi un proverbe → ⚪ proverb
- donne-moi un dicton du jour → ⚪ proverb
- raconte-moi un fait intéressant → ⚪ trivia
- dis-moi quelque chose que je ne sais pas → ⚪ trivia
- raconte-moi une anecdote → ⚪ trivia
- c'est quoi le saviez-vous du jour ? → ⚪ trivia
- fais-moi une devinette sur les animaux → ⚪ riddle {topic: animaux}
- raconte une histoire de Noël → ⚪ story {theme: noel}
- raconte une histoire qui fait peur → ⚪ story {scary: true}
- raconte une histoire de super-héros → ⚪ story {theme: superhero}

### Jeux, quiz, apprentissage, devoirs

- jouons à un jeu → ⚪ game
- on joue à quelque chose ? → ⚪ game
- joue au quiz → ⚪ quiz
- pose-moi une question de culture → ⚪ quiz {topic: culture}
- fais-moi un quiz sur les animaux → ⚪ quiz {topic: animaux}
- quiz sur les capitales → ⚪ quiz {topic: capitales}
- quiz de maths → ⚪ quiz {topic: maths}
- quiz pour les enfants → ⚪ quiz {for: enfants}
- joue au jeu des devinettes → ⚪ game {type: devinettes}
- joue à Jacques a dit → ⚪ game {type: "Jacques a dit"}
- joue au jeu des 7 familles → ⚪ game
- on joue à un jeu de mots → ⚪ game {type: mots}
- joue au pendu → ⚪ game {type: pendu}
- joue aux échecs → ⚪ game {type: échecs}
- joue au morpion → ⚪ game {type: morpion}
- lance un jeu de société → ⚪ game
- on joue au vrai ou faux ? → ⚪ game {type: "vrai ou faux"}
- fais un blind test → ⚪ quiz {type: "blind test"}
- blind test années 90 → ⚪ quiz {type: "blind test", theme: "années 90"}
- joue un blind test musical → ⚪ quiz {type: "blind test"}
- c'est mon tour ou le tien ? → ⚪ game
- donne-moi un indice → ⚪ game {hint: true}
- je donne ma langue au chat → ⚪ game {surrender: true}
- la réponse ? → ⚪ game {answer: true}
- encore une question → ⚪ quiz {next: true}
- question suivante → ⚪ quiz {next: true}
- arrête le jeu → ⚪ game {stop: true}
- c'est quoi mon score ? → ⚪ game {score: true}
- apprends-moi quelque chose → ⚪ learning
- apprends-moi un mot d'anglais → ⚪ learning {lang: en}
- apprends-moi un mot d'espagnol → ⚪ learning {lang: es}
- apprends-moi une capitale → ⚪ learning {topic: capitales}
- apprends-moi les tables de multiplication → ⚪ learning {topic: tables}
- aide Tom pour ses devoirs → ⚪ homework {user: Tom}
- aide Zoé à compter → ⚪ homework {user: Zoé}
- corrige la dictée → ⚪ homework
- fais réciter les leçons à Tom → ⚪ homework {user: Tom, recite: true}
- apprends-moi l'alphabet en anglais → ⚪ learning
- donne-moi une idée de jeu pour la pluie → ⚪ game {weather: rain}
- occupe Zoé → ⚪ game {for: Zoé}
- occupe les enfants 20 minutes → ⚪ game {for: enfants, duration: 20min}
- c'est quoi une activité pour les enfants ? → ⚪ activity
- propose une activité calme → ⚪ activity {calm: true}
- propose un jeu d'intérieur → ⚪ game {indoor: true}
- une idée de bricolage → ⚪ activity {type: bricolage}

---

# Bloc D — Maison & tâches

## 21. Liste de courses — ajouts

> Matrice : verbes/formules × articles × rayons × unités/quantités. Cible ≈ 420.

### Formules d'ajout & articles

- ajoute du lait → ✅ addShoppingItem {text: lait}
- ajoute du pain → ✅ addShoppingItem {text: pain}
- ajoute des pommes → ✅ addShoppingItem {text: pommes}
- ajoute de la farine → ✅ addShoppingItem {text: farine}
- ajoute de l'eau → ✅ addShoppingItem {text: eau}
- ajoute un paquet de pâtes → ✅ addShoppingItem {text: "un paquet de pâtes"}
- ajoute une bouteille de vin → ✅ addShoppingItem {text: "une bouteille de vin"}
- ajoute à la liste de courses du lait → ✅ addShoppingItem {text: lait}
- ajoute du lait à ma liste → ✅ addShoppingItem {text: lait}
- ajoute du lait à la liste → ✅ addShoppingItem {text: lait}
- mets du lait sur la liste → ✅ addShoppingItem {text: lait}
- mets des œufs dans la liste → ✅ addShoppingItem {text: œufs}
- rajoute du pain → ✅ addShoppingItem {text: pain}
- rajoute des yaourts → ✅ addShoppingItem {text: yaourts}
- note du beurre → 🟡 addShoppingItem {text: beurre}
- note le lait → 🟡 addShoppingItem {text: lait}
- il me faut du lait → 🟡 addShoppingItem {text: lait}
- il me faut des pommes → 🟡 addShoppingItem {text: pommes}
- il faut acheter du pain → 🟡 addShoppingItem {text: pain}
- il faut du papier toilette → 🟡 addShoppingItem {text: "papier toilette"}
- j'ai besoin de lait → 🟡 addShoppingItem {text: lait}
- j'ai besoin de riz → 🟡 addShoppingItem {text: riz}
- on n'a plus de lait → 🟡 addShoppingItem {text: lait}
- on n'a plus de café → 🟡 addShoppingItem {text: café}
- il n'y a plus de sucre → 🟡 addShoppingItem {text: sucre}
- on est à court de savon → 🟡 addShoppingItem {text: savon}
- on a besoin de couches → 🟡 addShoppingItem {text: couches}
- ajoute du lait, du pain et des œufs → ✅ addShoppingItem {text: "lait, pain et œufs"}
- ajoute du lait et du pain → ✅ addShoppingItem {text: "lait et pain"}
- ajoute des pommes, des poires et des bananes → ✅ addShoppingItem {text: "pommes, poires et bananes"}
- ajoute du beurre et de la crème → ✅ addShoppingItem {text: "beurre et crème"}
- mets du café et du thé sur la liste → ✅ addShoppingItem {text: "café et thé"}
- ajoute les courses suivantes : lait, pain, œufs → ✅ addShoppingItem {text: "lait, pain, œufs"}
- mets sur la liste : tomates, courgettes → ✅ addShoppingItem {text: "tomates, courgettes"}
- ajoute 2 litres de lait → ✅ addShoppingItem {text: "2 litres de lait"}
- ajoute 1 kilo de pommes → ✅ addShoppingItem {text: "1 kilo de pommes"}
- ajoute 6 œufs → ✅ addShoppingItem {text: "6 œufs"}
- ajoute une douzaine d'œufs → ✅ addShoppingItem {text: "une douzaine d'œufs"}
- ajoute trois baguettes → ✅ addShoppingItem {text: "trois baguettes"}
- ajoute 500 grammes de beurre → ✅ addShoppingItem {text: "500 grammes de beurre"}
- ajoute une bouteille de lait → ✅ addShoppingItem {text: "une bouteille de lait"}
- ajoute un pot de confiture → ✅ addShoppingItem {text: "un pot de confiture"}
- ajoute un sachet de riz → ✅ addShoppingItem {text: "un sachet de riz"}

- ajoute une boîte de thon → ✅ addShoppingItem {text: "une boîte de thon"}
- ajoute deux paquets de gâteaux → ✅ addShoppingItem {text: "deux paquets de gâteaux"}
- ajoute un filet de poisson → ✅ addShoppingItem {text: "un filet de poisson"}
- ajoute une barquette de fraises → ✅ addShoppingItem {text: "une barquette de fraises"}
- ajoute une botte de radis → ✅ addShoppingItem {text: "une botte de radis"}
- ajoute une tranche de jambon → ✅ addShoppingItem {text: "une tranche de jambon"}
- ajoute une poche de pommes de terre → ✅ addShoppingItem {text: "une poche de pommes de terre"}
- ajoute des rouleaux d'essuie-tout → ✅ addShoppingItem {text: "rouleaux d'essuie-tout"}
- ajoute trois portions de fromage → ✅ addShoppingItem {text: "trois portions de fromage"}
- ajoute 4 yaourts → ✅ addShoppingItem {text: "4 yaourts"}
- ajoute du lait entier → ✅ addShoppingItem {text: "lait entier"}
- ajoute du lait demi-écrémé → ✅ addShoppingItem {text: "lait demi-écrémé"}
- ajoute du pain complet → ✅ addShoppingItem {text: "pain complet"}
- ajoute du pain de mie → ✅ addShoppingItem {text: "pain de mie"}
- ajoute de la farine de blé → ✅ addShoppingItem {text: "farine de blé"}
- ajoute du sucre en poudre → ✅ addShoppingItem {text: "sucre en poudre"}
- ajoute de l'huile d'olive → ✅ addShoppingItem {text: "huile d'olive"}
- ajoute du vinaigre balsamique → ✅ addShoppingItem {text: "vinaigre balsamique"}
- ajoute du sel fin → ✅ addShoppingItem {text: "sel fin"}
- ajoute du poivre noir → ✅ addShoppingItem {text: "poivre noir"}
- ajoute de la moutarde → ✅ addShoppingItem {text: moutarde}
- ajoute du ketchup → ✅ addShoppingItem {text: ketchup}
- ajoute de la mayonnaise → ✅ addShoppingItem {text: mayonnaise}
- ajoute du chocolat noir → ✅ addShoppingItem {text: "chocolat noir"}
- ajoute des céréales → ✅ addShoppingItem {text: céréales}
- ajoute du miel → ✅ addShoppingItem {text: miel}
- ajoute de la confiture de fraises → ✅ addShoppingItem {text: "confiture de fraises"}
- ajoute du jus d'orange → ✅ addShoppingItem {text: "jus d'orange"}
- ajoute de l'eau minérale → ✅ addShoppingItem {text: "eau minérale"}
- ajoute du sirop de menthe → ✅ addShoppingItem {text: "sirop de menthe"}
- ajoute des chips → ✅ addShoppingItem {text: chips}
- ajoute des biscuits → ✅ addShoppingItem {text: biscuits}
- ajoute du papier toilette → ✅ addShoppingItem {text: "papier toilette"}
- ajoute du savon → ✅ addShoppingItem {text: savon}
- ajoute du dentifrice → ✅ addShoppingItem {text: dentifrice}
- ajoute de la lessive → ✅ addShoppingItem {text: lessive}
- ajoute de l'essuie-tout → ✅ addShoppingItem {text: "essuie-tout"}
- ajoute du liquide vaisselle → ✅ addShoppingItem {text: "liquide vaisselle"}
- ajoute des sacs poubelle → ✅ addShoppingItem {text: "sacs poubelle"}
- ajoute de l'aluminium → ✅ addShoppingItem {text: aluminium}
- ajoute du film plastique → ✅ addShoppingItem {text: "film plastique"}
- ajoute du gel douche → ✅ addShoppingItem {text: "gel douche"}
- ajoute du shampoing → ✅ addShoppingItem {text: shampoing}

### Par rayon (fruits, boulangerie, viandes, poisson, crèmerie, épicerie…)

- ajoute des tomates → ✅ addShoppingItem {text: tomates}
- ajoute des carottes → ✅ addShoppingItem {text: carottes}
- ajoute des courgettes → ✅ addShoppingItem {text: courgettes}
- ajoute des oignons → ✅ addShoppingItem {text: oignons}
- ajoute de l'ail → ✅ addShoppingItem {text: ail}
- ajoute des pommes de terre → ✅ addShoppingItem {text: "pommes de terre"}
- ajoute des salades → ✅ addShoppingItem {text: salades}
- ajoute des concombres → ✅ addShoppingItem {text: concombres}
- ajoute des poivrons → ✅ addShoppingItem {text: poivrons}
- ajoute des champignons → ✅ addShoppingItem {text: champignons}
- ajoute des citrons → ✅ addShoppingItem {text: citrons}
- ajoute des bananes → ✅ addShoppingItem {text: bananes}
- ajoute des fraises → ✅ addShoppingItem {text: fraises}
- ajoute du raisin → ✅ addShoppingItem {text: raisin}
- ajoute des oranges → ✅ addShoppingItem {text: oranges}
- ajoute des kiwis → ✅ addShoppingItem {text: kiwis}
- ajoute de la salade verte → ✅ addShoppingItem {text: "salade verte"}
- ajoute des épinards → ✅ addShoppingItem {text: épinards}
- ajoute des brocolis → ✅ addShoppingItem {text: brocolis}
- ajoute des haricots verts → ✅ addShoppingItem {text: "haricots verts"}
- ajoute une baguette → ✅ addShoppingItem {text: baguette}
- ajoute deux baguettes → ✅ addShoppingItem {text: "deux baguettes"}
- ajoute du pain de campagne → ✅ addShoppingItem {text: "pain de campagne"}
- ajoute des croissants → ✅ addShoppingItem {text: croissants}
- ajoute des pains au chocolat → ✅ addShoppingItem {text: "pains au chocolat"}
- ajoute une brioche → ✅ addShoppingItem {text: brioche}
- ajoute un pain aux céréales → ✅ addShoppingItem {text: "pain aux céréales"}
- ajoute du poulet → ✅ addShoppingItem {text: poulet}
- ajoute du bœuf haché → ✅ addShoppingItem {text: "bœuf haché"}
- ajoute des saucisses → ✅ addShoppingItem {text: saucisses}
- ajoute des côtelettes → ✅ addShoppingItem {text: côtelettes}
- ajoute un rôti → ✅ addShoppingItem {text: rôti}
- ajoute du jambon → ✅ addShoppingItem {text: jambon}
- ajoute du lard → ✅ addShoppingItem {text: lard}
- ajoute du saumon → ✅ addShoppingItem {text: saumon}
- ajoute du cabillaud → ✅ addShoppingItem {text: cabillaud}
- ajoute des crevettes → ✅ addShoppingItem {text: crevettes}
- ajoute des moules → ✅ addShoppingItem {text: moules}
- ajoute des filets de poisson → ✅ addShoppingItem {text: "filets de poisson"}
- ajoute du beurre → ✅ addShoppingItem {text: beurre}
- ajoute de la crème fraîche → ✅ addShoppingItem {text: "crème fraîche"}
- ajoute du fromage → ✅ addShoppingItem {text: fromage}
- ajoute du camembert → ✅ addShoppingItem {text: camembert}
- ajoute du gruyère → ✅ addShoppingItem {text: gruyère}
- ajoute des yaourts nature → ✅ addShoppingItem {text: "yaourts nature"}
- ajoute des œufs → ✅ addShoppingItem {text: œufs}
- ajoute du fromage blanc → ✅ addShoppingItem {text: "fromage blanc"}
- ajoute de la mozzarella → ✅ addShoppingItem {text: mozzarella}
- ajoute des pâtes → ✅ addShoppingItem {text: pâtes}
- ajoute du riz → ✅ addShoppingItem {text: riz}
- ajoute de la semoule → ✅ addShoppingItem {text: semoule}
- ajoute des lentilles → ✅ addShoppingItem {text: lentilles}
- ajoute des pois chiches → ✅ addShoppingItem {text: "pois chiches"}
- ajoute du sucre → ✅ addShoppingItem {text: sucre}
- ajoute de l'huile → ✅ addShoppingItem {text: huile}
- ajoute du vinaigre → ✅ addShoppingItem {text: vinaigre}
- ajoute de la levure → ✅ addShoppingItem {text: levure}
- ajoute du chocolat en poudre → ✅ addShoppingItem {text: "chocolat en poudre"}
- ajoute des conserves de thon → ✅ addShoppingItem {text: "conserves de thon"}
- ajoute du bouillon → ✅ addShoppingItem {text: bouillon}
- ajoute des épices → ✅ addShoppingItem {text: épices}
- ajoute de la cannelle → ✅ addShoppingItem {text: cannelle}
- ajoute des frites surgelées → ✅ addShoppingItem {text: "frites surgelées"}
- ajoute des pizzas surgelées → ✅ addShoppingItem {text: "pizzas surgelées"}
- ajoute des petits pois surgelés → ✅ addShoppingItem {text: "petits pois surgelés"}
- ajoute de la glace → ✅ addShoppingItem {text: glace}
- ajoute des glaces → ✅ addShoppingItem {text: glaces}
- ajoute des poissons panés → ✅ addShoppingItem {text: "poissons panés"}
- ajoute des sodas → ✅ addShoppingItem {text: sodas}
- ajoute du jus de pomme → ✅ addShoppingItem {text: "jus de pomme"}
- ajoute de la bière → ✅ addShoppingItem {text: bière}
- ajoute du vin rouge → ✅ addShoppingItem {text: "vin rouge"}
- ajoute du coca → ✅ addShoppingItem {text: coca}
- ajoute du café → ✅ addShoppingItem {text: café}
- ajoute du thé → ✅ addShoppingItem {text: thé}
- ajoute des capsules de café → ✅ addShoppingItem {text: "capsules de café"}
- ajoute des mouchoirs → ✅ addShoppingItem {text: mouchoirs}
- ajoute du déodorant → ✅ addShoppingItem {text: déodorant}
- ajoute des couches → ✅ addShoppingItem {text: couches}
- ajoute des cotons → ✅ addShoppingItem {text: cotons}
- ajoute du maquillage → ✅ addShoppingItem {text: maquillage}
- ajoute de l'adoucissant → ✅ addShoppingItem {text: adoucissant}
- ajoute des éponges → ✅ addShoppingItem {text: éponges}
- ajoute du nettoyant sol → ✅ addShoppingItem {text: "nettoyant sol"}
- ajoute du produit vitres → ✅ addShoppingItem {text: "produit vitres"}
- ajoute des piles → ✅ addShoppingItem {text: piles}
- ajoute une ampoule → ✅ addShoppingItem {text: ampoule}

### Demandes contextuelles (vraie vie)

- on est en panne de lait → 🟡 addShoppingItem {text: lait}
- il me manque du beurre → 🟡 addShoppingItem {text: beurre}
- il ne me reste plus de pain → 🟡 addShoppingItem {text: pain}
- ajoute du lait pour demain → 🟡 addShoppingItem {text: lait, when: demain}
- mets du pain pour ce soir → 🟡 addShoppingItem {text: pain, when: soir}
- il faut du pain pour le petit-déjeuner → 🟡 addShoppingItem {text: pain}
- ajoute de quoi faire des crêpes → 🟡 addShoppingItem {text: "de quoi faire des crêpes"}
- ajoute les ingrédients pour une tarte → 🟡 addShoppingItem {text: "ingrédients pour une tarte"}
- il faut tout pour un gâteau → 🟡 addShoppingItem {text: "tout pour un gâteau"}
- mets ce qu'il faut pour la raclette → 🟡 addShoppingItem {text: "ce qu'il faut pour la raclette"}
- ajoute les courses de la semaine → 🟡 addShoppingItem {text: "courses de la semaine"}
- mets ce qu'il manque dans le frigo → 🟡 addShoppingItem {text: "ce qu'il manque dans le frigo"}
- regarde le frigo et ajoute ce qui manque → 🟡 add-camera-items-to-shopping {frigo}
- ajoute ce qu'il faut pour le dîner de ce soir → 🟡 addShoppingItem {text: "pour le dîner"}
- il me faut du lait en poudre pour Zoé → 🟡 addShoppingItem {text: "lait en poudre"}
- ajoute des couches taille 4 → 🟡 addShoppingItem {text: "couches taille 4"}
- ajoute des croquettes pour le chat → 🟡 addShoppingItem {text: "croquettes pour le chat"}
- ajoute de la nourriture pour le chien → 🟡 addShoppingItem {text: "nourriture pour le chien"}
- ajoute de la litière → 🟡 addShoppingItem {text: litière}
- mets des piles pour la télécommande → 🟡 addShoppingItem {text: "piles télécommande"}
- ajoute une carte d'anniversaire → 🟡 addShoppingItem {text: "carte d'anniversaire"}
- ajoute un cadeau pour Tom → 🟡 addShoppingItem {text: "cadeau pour Tom"}
- ajoute du pain d'épices → 🟡 addShoppingItem {text: "pain d'épices"}
- ajoute des bougies → 🟡 addShoppingItem {text: bougies}
- ajoute du papier cadeau → 🟡 addShoppingItem {text: "papier cadeau"}
- mets une bouteille de champagne → 🟡 addShoppingItem {text: champagne}
- ajoute du sirop pour la toux → 🟡 addShoppingItem {text: "sirop pour la toux"}
- ajoute des pansements → 🟡 addShoppingItem {text: pansements}
- ajoute du paracétamol → 🟡 addShoppingItem {text: paracétamol}
- ajoute des vitamines → 🟡 addShoppingItem {text: vitamines}
- il faut du produit pour la vaisselle → 🟡 addShoppingItem {text: "produit vaisselle"}
- ajoute du désodorisant → 🟡 addShoppingItem {text: désodorisant}
- ajoute du scotch → 🟡 addShoppingItem {text: scotch}
- ajoute de la colle → 🟡 addShoppingItem {text: colle}
- ajoute une carte SD → 🟡 addShoppingItem {text: "carte SD"}
- ajoute un câble USB → 🟡 addShoppingItem {text: "câble USB"}
- mets des croquettes et de la litière → 🟡 addShoppingItem {text: "croquettes et litière"}
- mets tout pour la rentrée → 🟡 addShoppingItem {text: "tout pour la rentrée"}
- ajoute des cahiers pour Tom → 🟡 addShoppingItem {text: "cahiers pour Tom"}
- ajoute des stylos → 🟡 addShoppingItem {text: stylos}
- ajoute une trousse → 🟡 addShoppingItem {text: trousse}
- ajoute des feutres → 🟡 addShoppingItem {text: feutres}
- ajoute de la peinture → 🟡 addShoppingItem {text: peinture}
- il faut du terreau pour les plantes → 🟡 addShoppingItem {text: terreau}
- ajoute des graines de tomates → 🟡 addShoppingItem {text: "graines de tomates"}
- ajoute de l'engrais → 🟡 addShoppingItem {text: engrais}
- ajoute du charbon pour le barbecue → 🟡 addShoppingItem {text: "charbon barbecue"}
- ajoute des allume-feu → 🟡 addShoppingItem {text: "allume-feu"}
- ajoute du sel pour le lave-vaisselle → 🟡 addShoppingItem {text: "sel lave-vaisselle"}
- ajoute du liquide de rinçage → 🟡 addShoppingItem {text: "liquide rinçage"}
- ajoute des pastilles lave-vaisselle → 🟡 addShoppingItem {text: "pastilles lave-vaisselle"}
- ajoute de la lessive pour le noir → 🟡 addShoppingItem {text: "lessive noir"}
- ajoute des recharges de savon → 🟡 addShoppingItem {text: "recharges savon"}
- ajoute des filtres à café → 🟡 addShoppingItem {text: "filtres à café"}
- ajoute des capsules de café pour la machine → 🟡 addShoppingItem {text: "capsules de café"}
- ajoute du papier cuisson → 🟡 addShoppingItem {text: "papier cuisson"}
- ajoute de l'alu pour le four → 🟡 addShoppingItem {text: aluminium}
- ajoute des sacs congélation → 🟡 addShoppingItem {text: "sacs congélation"}
- ajoute du film étirable → 🟡 addShoppingItem {text: "film étirable"}
- ajoute des boîtes de conservation → 🟡 addShoppingItem {text: "boîtes conservation"}
- ajoute de l'huile de tournesol → 🟡 addShoppingItem {text: "huile de tournesol"}
- ajoute du vinaigre blanc → 🟡 addShoppingItem {text: "vinaigre blanc"}
- ajoute du bicarbonate → 🟡 addShoppingItem {text: bicarbonate}
- ajoute de la maïzena → 🟡 addShoppingItem {text: maïzena}
- ajoute de la crème liquide → 🟡 addShoppingItem {text: "crème liquide"}
- ajoute du mascarpone → 🟡 addShoppingItem {text: mascarpone}
- ajoute de la ricotta → 🟡 addShoppingItem {text: ricotta}

### Quantités & unités

- ajoute un demi-litre de lait → ✅ addShoppingItem {text: "un demi-litre de lait"}
- ajoute 250 ml de crème → ✅ addShoppingItem {text: "250 ml de crème"}
- ajoute 1,5 kilo de pommes → ✅ addShoppingItem {text: "1,5 kilo de pommes"}
- ajoute 2 kilos de pommes de terre → ✅ addShoppingItem {text: "2 kilos de pommes de terre"}
- ajoute 750 grammes de farine → ✅ addShoppingItem {text: "750 grammes de farine"}
- ajoute 300 grammes de fromage → ✅ addShoppingItem {text: "300 grammes de fromage"}
- ajoute 1 litre de jus → ✅ addShoppingItem {text: "1 litre de jus"}
- ajoute une demi-douzaine d'œufs → ✅ addShoppingItem {text: "une demi-douzaine d'œufs"}
- ajoute cinq bananes → ✅ addShoppingItem {text: "cinq bananes"}
- ajoute dix tomates → ✅ addShoppingItem {text: "dix tomates"}
- ajoute deux paquets de riz → ✅ addShoppingItem {text: "deux paquets de riz"}
- ajoute trois boîtes de conserve → ✅ addShoppingItem {text: "trois boîtes de conserve"}
- ajoute quatre bouteilles d'eau → ✅ addShoppingItem {text: "quatre bouteilles d'eau"}
- ajoute six yaourts → ✅ addShoppingItem {text: "six yaourts"}
- ajoute huit tranches de jambon → ✅ addShoppingItem {text: "huit tranches de jambon"}
- ajoute une douzaine de croissants → ✅ addShoppingItem {text: "une douzaine de croissants"}
- ajoute un kilo de carottes → ✅ addShoppingItem {text: "un kilo de carottes"}
- ajoute un demi-kilo de beurre → ✅ addShoppingItem {text: "un demi-kilo de beurre"}
- ajoute 100 grammes de chocolat → ✅ addShoppingItem {text: "100 grammes de chocolat"}
- ajoute 200 grammes de lardons → ✅ addShoppingItem {text: "200 grammes de lardons"}
- ajoute 50 cl de lait → ✅ addShoppingItem {text: "50 cl de lait"}
- ajoute 33 cl de bière → ✅ addShoppingItem {text: "33 cl de bière"}
- ajoute 75 cl de vin → ✅ addShoppingItem {text: "75 cl de vin"}
- ajoute un pot de yaourt → ✅ addShoppingItem {text: "un pot de yaourt"}
- ajoute deux pots de confiture → ✅ addShoppingItem {text: "deux pots de confiture"}
- ajoute un paquet de biscuits → ✅ addShoppingItem {text: "un paquet de biscuits"}
- ajoute trois sachets de thé → ✅ addShoppingItem {text: "trois sachets de thé"}
- ajoute deux barquettes de viande → ✅ addShoppingItem {text: "deux barquettes de viande"}
- ajoute une botte de persil → ✅ addShoppingItem {text: "une botte de persil"}
- ajoute un bouquet de fleurs → ✅ addShoppingItem {text: "un bouquet de fleurs"}
- ajoute une poche de riz → ✅ addShoppingItem {text: "une poche de riz"}
- ajoute un filet d'oranges → ✅ addShoppingItem {text: "un filet d'oranges"}
- ajoute des portions individuelles → ✅ addShoppingItem {text: "portions individuelles"}
- ajoute deux rouleaux d'essuie-tout → ✅ addShoppingItem {text: "deux rouleaux d'essuie-tout"}
- ajoute une boîte de douze œufs → ✅ addShoppingItem {text: "une boîte de douze œufs"}
- ajoute trois conserves de thon → ✅ addShoppingItem {text: "trois conserves de thon"}
- ajoute un peu de lait → 🟡 addShoppingItem {text: lait}
- ajoute beaucoup de pain → 🟡 addShoppingItem {text: pain}
- ajoute assez de riz pour la semaine → 🟡 addShoppingItem {text: riz}

## 22. Liste de courses — lecture & gestion

> Matrice : lire × cocher/panier × retirer × terminer × en magasin. Cible ≈ 200.

### Lire la liste

- qu'est-ce qu'il y a dans la liste de courses ? → ✅ askShoppingList
- lis-moi la liste de courses → ✅ askShoppingList
- montre-moi la liste de courses → ✅ askShoppingList
- c'est quoi ma liste de courses ? → ✅ askShoppingList
- il y a quoi dans la liste de courses ? → ✅ askShoppingList
- contenu de la liste de courses → ✅ askShoppingList
- dans ma liste de courses → ✅ askShoppingList
- liste de courses → ✅ askShoppingList
- qu'est-ce que je dois acheter ? → 🟡 askShoppingList
- qu'est-ce qu'il me manque ? → 🟡 askShoppingList
- qu'est-ce qu'il reste à acheter ? → ✅ askShoppingList
- lis-moi ce qu'il faut acheter → 🟡 askShoppingList
- qu'est-ce qu'on a sur la liste ? → 🟡 askShoppingList
- combien d'articles sur la liste ? → 🟡 askShoppingList {count: true}
- il y a combien de choses à acheter ? → 🟡 askShoppingList {count: true}
- donne-moi la liste → ✅ askShoppingList
- affiche la liste de courses → ✅ askShoppingList
- mets la liste sur l'écran → 🟡 display {shopping}
- mets la liste sur l'écho → 🟡 display {shopping}
- envoie-moi la liste par message → 🟡 sendList {shopping}
- envoie-moi la liste de courses → 🟡 sendList {shopping}
- partage la liste avec Marc → 🟡 shareList {with: Marc}
- envoie la liste à Léa → 🟡 shareList {with: Léa}
- c'est quoi dans le panier ? → 🟡 manage-shopping-list {action: list}
- qu'est-ce que j'ai déjà pris ? → 🟡 manage-shopping-list {action: list}
- montre-moi le panier → 🟡 manage-shopping-list {action: list}
- qu'est-ce qui est coché ? → 🟡 manage-shopping-list {action: list}
- qu'est-ce qu'il reste ? → ✅ askShoppingList
- il me reste quoi à acheter ? → 🟡 askShoppingList
- lis la liste dans l'ordre des rayons → 🟡 askShoppingList {byAisle: true}
- organise la liste par rayon → 🟡 askShoppingList {byAisle: true}
- groupe la liste par rayon → 🟡 askShoppingList {byAisle: true}
- lis-moi juste les fruits et légumes → 🟡 askShoppingList {category: "fruits-legumes"}
- qu'est-ce qu'il y a en crèmerie ? → 🟡 askShoppingList {category: cremerie}
- qu'est-ce qu'il y a en boulangerie ? → 🟡 askShoppingList {category: boulangerie}
- qu'est-ce qu'il y a en épicerie ? → 🟡 askShoppingList {category: epicerie}
- qu'est-ce qu'il y a dans la liste pour l'hygiène ? → 🟡 askShoppingList {category: hygiene}
- dis-moi juste le nombre d'articles → 🟡 askShoppingList {count: true}
- est-ce que le lait est sur la liste ? → 🟡 askShoppingList {query: lait}
- est-ce que j'ai noté le pain ? → 🟡 askShoppingList {query: pain}
- j'ai mis des œufs ? → 🟡 askShoppingList {query: œufs}
- le beurre y est ? → 🟡 askShoppingList {query: beurre}
- est-ce que les pommes sont déjà sur la liste ? → 🟡 askShoppingList {query: pommes}
- est-ce qu'on a déjà des tomates ? → 🟡 askShoppingList {query: tomates}
- est-ce que j'ai noté tout ce qu'il faut ? → 🟡 askShoppingList {complete: true}
- est-ce que la liste est complète ? → 🟡 askShoppingList {complete: true}

### Panier, cocher, retirer, terminer

- coche le lait → 🟡 manage-shopping-list {action: take, item: lait}
- mets le lait dans le panier → 🟡 manage-shopping-list {action: take, item: lait}
- j'ai pris le lait → 🟡 manage-shopping-list {action: take, item: lait}
- c'est bon pour le pain → 🟡 manage-shopping-list {action: take, item: pain}
- coche le pain → 🟡 manage-shopping-list {action: take, item: pain}
- prends les pommes → 🟡 manage-shopping-list {action: take, item: pommes}
- j'ai les œufs → 🟡 manage-shopping-list {action: take, item: œufs}
- raye le beurre → 🟡 manage-shopping-list {action: take, item: beurre}
- coche tout → 🟡 takeAll
- j'ai tout pris → 🟡 takeAll
- marque tout comme pris → 🟡 takeAll
- vide la liste → 🟡 clearList
- efface la liste → 🟡 clearList
- supprime le lait de la liste → 🟡 manage-shopping-list {action: remove, item: lait}
- enlève le pain → 🟡 manage-shopping-list {action: remove, item: pain}
- retire les tomates → 🟡 manage-shopping-list {action: remove, item: tomates}
- supprime tout → 🟡 clearList
- enlève ce qui est pris → 🟡 clearTaken
- remets le lait sur la liste → 🟡 manage-shopping-list {action: untake, item: lait}
- finalement je n'ai pas pris le lait → 🟡 manage-shopping-list {action: untake, item: lait}
- décoche le pain → 🟡 manage-shopping-list {action: untake, item: pain}
- remets tout sur la liste → 🟡 manage-shopping-list {action: uncheck}
- décoche tout → 🟡 manage-shopping-list {action: uncheck}
- annule les coches → 🟡 manage-shopping-list {action: uncheck}
- j'ai fait une erreur, décoche tout → 🟡 manage-shopping-list {action: uncheck}
- j'ai fini les courses → 🟡 manage-shopping-list {action: finish}
- termine la liste → 🟡 manage-shopping-list {action: finish}
- archive les courses → 🟡 manage-shopping-list {action: finish}
- valide les courses → 🟡 manage-shopping-list {action: finish}
- la liste est terminée → 🟡 manage-shopping-list {action: finish}
- range les courses → 🟡 manage-shopping-list {action: finish}
- j'ai tout acheté → 🟡 manage-shopping-list {action: finish}
- réessaie de structurer la liste → 🟡 manage-shopping-list {action: restructure}
- analyse la liste → 🟡 manage-shopping-list {action: restructure}
- la liste n'est pas triée → 🟡 manage-shopping-list {action: restructure}
- applique les demandes telles quelles → 🟡 manage-shopping-list {action: applyFallback}
- structure la liste → 🟡 manage-shopping-list {action: restructure}
- il reste des demandes en attente → 🟡 manage-shopping-list {action: list}
- montre-moi les demandes non traitées → 🟡 manage-shopping-list {action: list}
- montre-moi l'historique des courses → 🟡 history {shopping}
- c'est quoi la dernière liste ? → 🟡 history {shopping}
- qu'est-ce que j'ai acheté la dernière fois ? → 🟡 history {shopping}
- combien j'ai dépensé aux courses ? → ⚪ budget {shopping}
- remets la liste d'hier → 🟡 history {shopping, restore: true}
- reprends la liste de la semaine dernière → 🟡 history {shopping, restore: true}
- ajoute ce qu'on a oublié la dernière fois → 🟡 history {shopping, missing: true}
- envoie la liste terminée à Marc → 🟡 shareList {with: Marc, archived: true}
- la liste est vide → ✅ askShoppingList
- il n'y a rien dans la liste → ✅ askShoppingList
- la liste n'est pas encore prête → ✅ askShoppingList

### En magasin, oublis, planification

- je suis au magasin → 🟡 mode {shopping}
- je pars faire les courses → 🟡 mode {shopping}
- je suis en train de faire les courses → 🟡 mode {shopping}
- rappelle-moi ce qu'il reste → 🟡 askShoppingList
- qu'est-ce qu'il me reste à prendre ? → 🟡 askShoppingList
- lis-moi ce qui reste → 🟡 askShoppingList
- coche le lait, je viens de le prendre → 🟡 manage-shopping-list {action: take, item: lait}
- je n'ai pas trouvé le beurre → 🟡 manage-shopping-list {action: list, item: beurre, missing: true}
- pas de beurre, note-le → 🟡 addShoppingItem {text: beurre}
- il n'y avait pas de crème → 🟡 manage-shopping-list {action: list, missing: true}
- il n'y a plus de lait en rayon → 🟡 note {unavailable: lait}
- je prends le lait en bio → 🟡 manage-shopping-list {action: take, item: lait}
- remplace le lait par du lait d'amande → 🟡 manage-shopping-list {action: remove, item: lait}
- j'ai pris deux baguettes au lieu d'une → 🟡 manage-shopping-list {action: take, item: baguette}
- mets à jour la quantité de lait → 🟡 manage-shopping-list {action: list, item: lait}
- j'ai pris autre chose → 🟡 manage-shopping-list {action: list}
- ajoute des chips, tant pis → 🟡 addShoppingItem {text: chips}
- j'ai oublié la liste, redis-la-moi → 🟡 askShoppingList
- combien il me reste d'articles ? → 🟡 askShoppingList {count: true}
- il me reste beaucoup de choses ? → 🟡 askShoppingList {count: true}
- j'ai presque fini → 🟡 manage-shopping-list {action: list}
- je sors du magasin → 🟡 mode {present}
- je suis rentré des courses → 🟡 mode {present}
- range les courses dans le frigo → 🟡 groceries {store: frigo}
- rappelle-moi où j'ai rangé les courses → 🟡 groceries {location: true}
- est-ce que j'ai acheté le lait ? → 🟡 history {shopping, query: lait}
- j'ai oublié le pain → 🟡 addShoppingItem {text: pain}
- il faut y retourner pour le pain → 🟡 addShoppingItem {text: pain}
- ajoute le pain pour la prochaine fois → 🟡 addShoppingItem {text: pain, when: next}
- mets le pain dans la prochaine liste → 🟡 addShoppingItem {text: pain, when: next}
- on a oublié le beurre → 🟡 addShoppingItem {text: beurre}
- note ce qu'on a oublié → 🟡 addShoppingItem {text: "ce qu'on a oublié"}
- refais la liste pour la semaine → 🟡 shoppingPlan {week: true}
- prépare la liste de la semaine → 🟡 shoppingPlan {week: true}
- fais une liste pour le week-end → 🟡 shoppingPlan {when: weekend}
- prépare une liste pour un dîner de 6 personnes → 🟡 shoppingPlan {guests: 6}
- fais une liste pour les vacances → 🟡 shoppingPlan {when: vacances}
- génère la liste à partir du menu de la semaine → 🟡 shoppingPlan {fromMenu: true}
- ajoute tout ce qu'il faut pour la semaine → 🟡 shoppingPlan {week: true}
- la liste est trop longue, raccourcis → 🟡 manage-shopping-list {action: list}
- classe la liste par ordre d'importance → 🟡 askShoppingList {sort: priority}
- mets le frais en premier → 🟡 askShoppingList {sort: fresh}
- mets le lait et le pain en haut de la liste → 🟡 manage-shopping-list {action: list, order: [lait, pain]}
- déplace le lait en premier → 🟡 manage-shopping-list {action: list, move: lait}

## 23. Recettes — chercher, enregistrer, courses

> Matrice : chercher/idées × enregistrer/lire × adapter/partager × courses. Cible ≈ 250.

### Chercher une recette & idées

- cherche une recette de poulet → ✅ searchRecipe {text: poulet}
- cherche une recette de poulet basquaise → ✅ searchRecipe {text: "poulet basquaise"}
- cherche-moi une recette de gratin → ✅ searchRecipe {text: gratin}
- cherche une recette de gratin dauphinois → ✅ searchRecipe {text: "gratin dauphinois"}
- trouve une recette de crêpes → ✅ searchRecipe {text: crêpes}
- trouve-moi une recette de gâteau au chocolat → ✅ searchRecipe {text: "gâteau au chocolat"}
- cherche des recettes de pâtes → ✅ searchRecipe {text: pâtes}
- cherche une recette végétarienne → ✅ searchRecipe {text: végétarienne}
- cherche une recette rapide → ✅ searchRecipe {text: rapide}
- cherche une recette facile → ✅ searchRecipe {text: facile}
- je veux une recette de tarte aux pommes → ✅ searchRecipe {text: "tarte aux pommes"}
- une recette de quiche lorraine → ✅ searchRecipe {text: "quiche lorraine"}
- une recette de blanquette → ✅ searchRecipe {text: blanquette}
- une recette de bœuf bourguignon → ✅ searchRecipe {text: "bœuf bourguignon"}
- une recette de ratatouille → ✅ searchRecipe {text: ratatouille}
- une recette de lasagnes → ✅ searchRecipe {text: lasagnes}
- une recette de risotto → ✅ searchRecipe {text: risotto}
- une recette de pizza → ✅ searchRecipe {text: pizza}
- une recette de soupe → ✅ searchRecipe {text: soupe}
- une recette de salade → ✅ searchRecipe {text: salade}
- une recette de dessert → ✅ searchRecipe {text: dessert}
- une recette de crème brûlée → ✅ searchRecipe {text: "crème brûlée"}
- une recette de mousse au chocolat → ✅ searchRecipe {text: "mousse au chocolat"}
- une recette de pain maison → ✅ searchRecipe {text: "pain maison"}
- une recette de brioche → ✅ searchRecipe {text: brioche}
- une recette de crumble → ✅ searchRecipe {text: crumble}
- une recette de tiramisu → ✅ searchRecipe {text: tiramisu}
- une recette de clafoutis → ✅ searchRecipe {text: clafoutis}
- une recette de raclette → ✅ searchRecipe {text: raclette}
- une recette de fondue → ✅ searchRecipe {text: fondue}
- une recette de chili → ✅ searchRecipe {text: chili}
- une recette de curry → ✅ searchRecipe {text: curry}
- une recette de couscous → ✅ searchRecipe {text: couscous}
- une recette de paella → ✅ searchRecipe {text: paella}
- une recette de poulet rôti → ✅ searchRecipe {text: "poulet rôti"}
- une recette de saumon → ✅ searchRecipe {text: saumon}
- une recette de légumes → ✅ searchRecipe {text: légumes}
- une recette sans gluten → 🟡 searchRecipe {text: "sans gluten"}
- une recette sans lactose → 🟡 searchRecipe {text: "sans lactose"}
- une recette pour bébé → 🟡 searchRecipe {text: bébé}
- une recette pour les enfants → 🟡 searchRecipe {text: enfants}
- une recette pour un dîner romantique → 🟡 searchRecipe {text: "dîner romantique"}
- une recette pour 6 personnes → 🟡 searchRecipe {serves: 6}
- une recette pas chère → 🟡 searchRecipe {text: "pas chère"}
- une recette avec du poulet → 🟡 searchRecipe {ingredient: poulet}
- une recette avec ce qu'il y a dans le frigo → 🟡 searchRecipe {fromFridge: true}
- une recette avec des courgettes → 🟡 searchRecipe {ingredient: courgettes}
- une recette avec du riz → 🟡 searchRecipe {ingredient: riz}
- qu'est-ce que je peux cuisiner ? → 🟡 recipeSuggest
- qu'est-ce qu'on mange ce soir ? → 🟡 recipeSuggest {when: soir}
- propose-moi un menu → 🟡 recipeSuggest
- donne-moi une idée de plat → 🟡 recipeSuggest
- une idée de repas rapide → 🟡 recipeSuggest {fast: true}
- qu'est-ce que je peux faire avec des œufs ? → 🟡 recipeSuggest {ingredient: œufs}
- qu'est-ce que je peux faire avec les restes ? → 🟡 recipeSuggest {leftovers: true}
- cherche la meilleure recette de poulet basquaise → 🟡 searchRecipe {text: "poulet basquaise", sort: rating}
- prends la meilleure recette de gratin → 🟡 save-recipe {query: gratin, index: 0}
- montre-moi les recettes de pâtes → ✅ searchRecipe {text: pâtes}
- je cherche une recette de muffins → ✅ searchRecipe {text: muffins} *(déclaré après que `mine.ts` l'ait trouvé en gain flou (0,79) : la boucle de l'outil se referme)*
- je cherche des recettes de pâtes → ✅ searchRecipe {text: pâtes}
- je cherches une recette de muffins → ✅ searchRecipe {text: muffins} *(faute de frappe : reste un gain **flou**, par nature — le rapport se lit, il ne s'exécute pas)*
- quelles recettes tu as ? → 🟡 list-recipes
- liste mes recettes → 🟡 list-recipes
- quelles sont mes recettes ? → 🟡 list-recipes
- montre-moi la bibliothèque de recettes → 🟡 list-recipes
- qu'est-ce que j'ai comme recettes ? → 🟡 list-recipes
- combien de recettes j'ai ? → 🟡 list-recipes {count: true}
- j'ai une recette de crêpes ? → 🟡 list-recipes {query: crêpes}
- cherche dans mes recettes → 🟡 list-recipes {query: true}
- est-ce que j'ai déjà enregistré cette recette ? → 🟡 list-recipes {query: true}

### Enregistrer, lire, adapter, partager, courses

> **Deux familles.** « sauvegarde la » / « ajoute la » sont **elliptiques** : elles vivent
> dans l'espace `recipes` (actif après une recherche) et prennent la recette en cours.
> Les tournures d'ingrédients sont **globales** — la phrase nomme sa recette, ou elle prend
> l'objet du contexte (`fromFocus: recipe`) — et **sans recette en main l'action demande
> laquelle** plutôt que d'importer au hasard. « ajoute la » veut dire **la recette**,
> jamais ses ingrédients.

- enregistre cette recette → ✅ saveRecipe *(espace recettes ; `saveScanToRecipes` hors espace)*
- sauvegarde la recette → ✅ saveRecipe *(espace recettes)*
- garde la recette → ✅ saveRecipe *(espace recettes)*
- ajoute la recette à mes recettes → ✅ saveRecipe *(espace recettes)*
- mets la recette dans mes recettes → ✅ saveRecipe *(espace recettes)*
- sauvegarde la recette du poulet basquaise → ✅ saveRecipe {text: "poulet basquaise"}
- sauvegarde la → ✅ saveRecipe {text: <la requête cherchée>}
- enregistre la → ✅ saveRecipe
- garde la → ✅ saveRecipe
- ajoute la → ✅ saveRecipe *(la recette, jamais les ingrédients)*
- ok ajoute la → ✅ saveRecipe *("ok" est une préface : `LEAD_INS`)*
- ajoute les ingrédients de la recette au poulet basquaise → ✅ addRecipeIngredients {text: "poulet basquaise"} *(à froid)*
- ajoute les ingrédients aux courses → ✅ addRecipeIngredients {text: <la recette en cours, sinon QUESTION>}
- ajoute ses ingrédients → ✅ addRecipeIngredients {text: <la recette en cours, sinon QUESTION>}
- mets ses ingrédients → ✅ addRecipeIngredients {text: <la recette en cours, sinon QUESTION>}
- enregistre la dernière recette → 🟡 save-recipe {last: true}
- enregistre la meilleure recette de lasagnes → 🟡 save-recipe {query: lasagnes, index: 0}
- garde la deuxième recette → 🟡 save-recipe {index: 1} *(un index parlé n'est pas extrait)*
- prends la première recette → 🟡 save-recipe {index: 0}
- enregistre la dernière recette → 🟡 save-recipe {last: true}
- sauvegarde la recette du poulet basquaise → 🟡 save-recipe {query: "poulet basquaise"}
- enregistre la meilleure recette de lasagnes → 🟡 save-recipe {query: lasagnes, index: 0}
- garde la deuxième recette → 🟡 save-recipe {index: 1}
- prends la première recette → 🟡 save-recipe {index: 0}
- enregistre la recette depuis ce lien → 🟡 save-recipe {url: true}
- sauvegarde cette page de recette → 🟡 save-recipe {url: true}
- mets cette recette de côté → 🟡 save-recipe
- ouvre la recette de crêpes → 🟡 read-recipe {query: crêpes}
- lis-moi la recette → 🟡 read-recipe
- lis-moi les ingrédients → 🟡 read-recipe {part: ingredients}
- lis-moi les étapes → 🟡 read-recipe {part: steps}
- c'est quoi les ingrédients de la tarte ? → 🟡 read-recipe {query: tarte, part: ingredients}
- combien d'ingrédients ? → 🟡 read-recipe {part: ingredients, count: true}
- combien de temps de cuisson ? → 🟡 read-recipe {part: time}
- c'est pour combien de personnes ? → 🟡 read-recipe {part: serves}
- c'est quoi la recette des crêpes ? → 🟡 read-recipe {query: crêpes}
- rappelle-moi la recette → 🟡 read-recipe
- ouvre la recette sur l'écran → 🟡 display {recipe}
- affiche la recette sur l'écran de la cuisine → 🟡 display {recipe, cuisine}
- mets la recette sur l'écho → 🟡 display {recipe}
- envoie-moi la recette → 🟡 shareRecipe
- partage la recette avec Léa → 🟡 shareRecipe {with: Léa}
- imprime la recette → ⚪ print {recipe}
- ajoute les ingrédients de la recette aux courses → ✅ addRecipeIngredients {text: true}
- ajoute les ingrédients de la tarte aux courses → ✅ addRecipeIngredients {text: tarte}
- mets les ingrédients des crêpes sur la liste → ✅ addRecipeIngredients {text: crêpes}
- ajoute ce qu'il faut pour la quiche → ✅ addRecipeIngredients {text: quiche}
- ajoute les ingrédients du gâteau au chocolat → ✅ addRecipeIngredients {text: "gâteau au chocolat"}
- mets tout ce qu'il faut pour le poulet basquaise → ✅ addRecipeIngredients {text: "poulet basquaise"}
- ajoute les ingrédients de la recette à ma liste de courses → ✅ addRecipeIngredients {text: true}
- liste les ingrédients de la recette → 🟡 read-recipe {part: ingredients}
- je n'ai pas tout, ajoute ce qui manque → 🟡 addRecipeIngredients {missing: true}
- ajoute seulement ce qui me manque → 🟡 addRecipeIngredients {missing: true}
- supprime la recette de crêpes → 🟡 removeRecipe {query: crêpes}
- efface cette recette → 🟡 removeRecipe
- enlève la recette de mes recettes → 🟡 removeRecipe
- modifie la recette → 🟡 editRecipe
- change le nombre de personnes de la recette → 🟡 editRecipe {serves: true}
- adapte la recette pour 8 personnes → 🟡 scaleRecipe {serves: 8}
- divise la recette par deux → 🟡 scaleRecipe {factor: 0.5}
- double les quantités → 🟡 scaleRecipe {factor: 2}
- mets la recette en favori → 🟡 favoriteRecipe
- note la recette 5 étoiles → 🟡 rateRecipe {stars: 5}
- ajoute une note à la recette → 🟡 editRecipe {note: true}
- ajoute la photo de la recette → 🟡 editRecipe {photo: true}
- écris ma propre recette → 🟡 createRecipe
- crée une recette de crêpes maison → 🟡 createRecipe {title: "crêpes maison"}
- ajoute une recette manuellement → 🟡 createRecipe
- sauvegarde ma recette de famille → 🟡 createRecipe
- exporte la recette → ⚪ export {recipe}
- partage la recette sur le téléphone → 🟡 shareRecipe {to: phone}

### Recherche web, styles, occasions

- cherche sur internet une recette → 🟡 searchRecipe {web: true}
- trouve la recette sur Marmiton → 🟡 searchRecipe {source: marmiton}
- cherche la recette sur le site → 🟡 searchRecipe {web: true}
- prends la recette la mieux notée → 🟡 save-recipe {sort: rating, index: 0}
- prends celle avec le plus d'avis → 🟡 save-recipe {sort: reviews, index: 0}
- prends la recette la plus rapide → 🟡 save-recipe {sort: fast}
- donne-moi le lien de la recette → 🟡 read-recipe {link: true}
- ouvre le lien de la recette → 🟡 openLink {recipe}
- cherche une recette avec une vidéo → 🟡 searchRecipe {video: true}
- cherche une recette en vidéo → 🟡 searchRecipe {video: true}
- mets la vidéo de la recette → 🟡 display {recipe, video: true}
- cherche une recette de chef → 🟡 searchRecipe {text: "recette de chef"}
- cherche une recette étoilée → 🟡 searchRecipe {text: "recette étoilée"}
- cherche une recette traditionnelle → 🟡 searchRecipe {text: traditionnelle}
- cherche une recette régionale → 🟡 searchRecipe {text: régionale}
- cherche une recette du Sud-Ouest → 🟡 searchRecipe {text: "Sud-Ouest"}
- cherche une recette italienne → 🟡 searchRecipe {text: italienne}
- cherche une recette asiatique → 🟡 searchRecipe {text: asiatique}
- cherche une recette mexicaine → 🟡 searchRecipe {text: mexicaine}
- cherche une recette de saison → 🟡 searchRecipe {season: true}
- cherche une recette d'hiver → 🟡 searchRecipe {season: hiver}
- cherche une recette d'été → 🟡 searchRecipe {season: ete}
- cherche une recette de Noël → 🟡 searchRecipe {text: noel}
- cherche une recette à congeler → 🟡 searchRecipe {freezer: true}
- cherche une recette à emporter → 🟡 searchRecipe {takeaway: true}
- cherche une recette pour la lunchbox → 🟡 searchRecipe {lunchbox: true}
- cherche une recette pour un pique-nique → 🟡 searchRecipe {picnic: true}
- cherche une recette pour la randonnée → 🟡 searchRecipe {hiking: true}
- cherche une recette pour un apéro → 🟡 searchRecipe {apero: true}
- cherche une recette de cocktail → ⚪ recipe {cocktail}

## 24. Cuisine en cours (session)

> Matrice : lancer × progresser × questions × minuteurs d'étape × finir. Cible ≈ 240.

### Lancer la recette

- cuisine le gratin dauphinois → ✅ startCooking {text: "gratin dauphinois"}
- cuisine la quiche → ✅ startCooking {text: quiche}
- cuisine les lasagnes → ✅ startCooking {text: lasagnes}
- cuisine une pizza → ✅ startCooking {text: pizza}
- je cuisine le poulet → ✅ startCooking {text: poulet}
- on cuisine les crêpes → ✅ startCooking {text: crêpes}
- commence la recette → ✅ startCooking
- commencer la recette → ✅ startCooking
- lance la recette → ✅ startCooking
- démarre la recette → ✅ startCooking
- lance la recette de crêpes → ✅ startCooking {text: crêpes}
- démarre la recette du gratin → ✅ startCooking {text: gratin}
- commence à cuisiner → ✅ startCooking
- on commence à cuisiner → ✅ startCooking
- je commence la recette → ✅ startCooking
- je démarre la cuisine → ✅ startCooking
- c'est parti pour la recette → ✅ startCooking
- lance la cuisine → ✅ startCooking
- mets la recette en route → ✅ startCooking
- ouvre la recette pour cuisiner → ✅ startCooking
- affiche la recette étape par étape → 🟡 startCooking {mode: steps}
- on fait le dîner → 🟡 startCooking
- on prépare le repas → 🟡 startCooking
- je prépare la tarte → 🟡 startCooking {text: tarte}
- aide-moi à cuisiner → 🟡 startCooking
- guide-moi pour la recette → 🟡 startCooking
- mets la recette sur l'écran de la cuisine → 🟡 display {recipe, cuisine}
- ouvre la recette sur la tablette → 🟡 display {recipe, tablette}
- affiche la première étape → 🟡 startCooking {step: 1}
- je vais faire des crêpes → 🟡 startCooking {text: crêpes}
- je me lance dans le gâteau → 🟡 startCooking {text: gâteau}
- on attaque la recette → 🟡 startCooking
- cuisine avec moi → 🟡 startCooking
- lis-moi la recette pendant que je cuisine → 🟡 startCooking {read: true}
- c'est quoi la première étape ? → 🟡 read-recipe {part: step1}
- montre-moi l'étape 1 → 🟡 read-recipe {step: 1}
- on reprend la recette → 🟡 startCooking {resume: true}
- reprends où on en était → 🟡 cookNext {resume: true}
- où on en était ? → 🟡 cookNext
- mets la recette de côté, on reprend plus tard → 🟡 pauseCooking

### Progresser dans la recette

- j'ai ajouté les oignons → ✅ cookProgress {text: oignons}
- j'ai mis la farine → ✅ cookProgress {text: farine}
- j'ai versé le lait → ✅ cookProgress {text: lait}
- j'ai coupé les tomates → ✅ cookProgress {text: tomates}
- j'ai mélangé → ✅ cookProgress
- j'ai terminé cette étape → ✅ cookProgress
- c'est fait → ✅ cookProgress
- c'est bon → ✅ cookProgress
- étape suivante → ✅ cookProgress
- étape d'après → ✅ cookProgress
- on passe à la suite → ✅ cookProgress
- on passe à l'étape → ✅ cookProgress
- suivant → ✅ cookProgress
- j'ai ajouté le beurre → ✅ cookProgress {text: beurre}
- j'ai ajouté les œufs → ✅ cookProgress {text: œufs}
- j'ai ajouté le sucre → ✅ cookProgress {text: sucre}
- j'ai mis le sel → ✅ cookProgress {text: sel}
- j'ai mis le poivre → ✅ cookProgress {text: poivre}
- j'ai versé la crème → ✅ cookProgress {text: crème}
- j'ai coupé les courgettes → ✅ cookProgress {text: courgettes}
- j'ai coupé l'ail → ✅ cookProgress {text: ail}
- j'ai mélangé la pâte → ✅ cookProgress {text: pâte}
- j'ai fouetté les blancs → ✅ cookProgress {text: blancs}
- j'ai préchauffé le four → ✅ cookProgress {text: four}
- j'ai mis au four → ✅ cookProgress {text: four}
- j'ai sorti du four → ✅ cookProgress {text: four}
- j'ai laissé mijoter → ✅ cookProgress
- j'ai égoutté les pâtes → ✅ cookProgress {text: pâtes}
- j'ai râpé le fromage → ✅ cookProgress {text: fromage}
- j'ai épluché les pommes de terre → ✅ cookProgress {text: "pommes de terre"}
- j'ai beurré le moule → ✅ cookProgress {text: moule}
- j'ai fariné le plan de travail → ✅ cookProgress {text: "plan de travail"}
- j'ai ajouté la levure → ✅ cookProgress {text: levure}
- j'ai pétri la pâte → ✅ cookProgress {text: pâte}
- j'ai laissé lever la pâte → ✅ cookProgress {text: pâte}
- j'ai badigeonné le gâteau → ✅ cookProgress {text: gâteau}
- j'ai nappé de sauce → ✅ cookProgress {text: sauce}
- j'ai assaisonné → ✅ cookProgress
- j'ai goûté, c'est bon → ✅ cookProgress
- j'ai salé → ✅ cookProgress
- j'ai poivré → ✅ cookProgress
- j'ai ajouté du chocolat → ✅ cookProgress {text: chocolat}
- j'ai fait fondre le beurre → ✅ cookProgress {text: beurre}
- j'ai cassé les œufs → ✅ cookProgress {text: œufs}
- j'ai séparé les blancs → ✅ cookProgress
- j'ai monté les blancs → ✅ cookProgress
- j'ai incorporé la farine → ✅ cookProgress {text: farine}
- j'ai versé dans le moule → ✅ cookProgress {text: moule}
- j'ai enfourné → ✅ cookProgress
- j'ai laissé refroidir → ✅ cookProgress
- j'ai démoulé → ✅ cookProgress
- j'ai décoré → ✅ cookProgress
- c'est prêt pour l'étape suivante → ✅ cookProgress
- l'étape est finie → ✅ cookProgress
- j'ai fini cette étape → ✅ cookProgress
- on peut avancer → ✅ cookProgress
- je passe à la suivante → ✅ cookProgress
- étape terminée → ✅ cookProgress
- voilà, c'est fait → ✅ cookProgress
- j'ai mis les oignons à revenir → ✅ cookProgress {text: oignons}
- j'ai fait revenir la viande → ✅ cookProgress {text: viande}
- j'ai doré le poulet → ✅ cookProgress {text: poulet}
- j'ai fait blondir → ✅ cookProgress
- j'ai ajouté les épices → ✅ cookProgress {text: épices}
- j'ai mis le bouillon → ✅ cookProgress {text: bouillon}
- j'ai couvert → ✅ cookProgress
- j'ai baissé le feu → ✅ cookProgress
- j'ai mis à feu doux → ✅ cookProgress
- j'ai mis à feu vif → ✅ cookProgress
- j'ai remué → ✅ cookProgress
- j'ai laissé réduire → ✅ cookProgress

### Questions pendant la cuisson, minuteurs, fin

- et ensuite ? → ✅ cookNext
- on fait quoi maintenant ? → ✅ cookNext
- c'est quoi la suite ? → ✅ cookNext
- où on en est ? → ✅ cookNext
- quelle étape ? → ✅ cookNext
- prochaine étape → ✅ cookNext
- c'est quoi la prochaine étape ? → ✅ cookNext
- lis-moi l'étape suivante → ✅ cookNext
- rappelle-moi l'étape → ✅ cookNext
- répète l'étape → ✅ cookNext {repeat: true}
- je n'ai pas compris l'étape → ✅ cookNext {repeat: true}
- combien de temps on cuit les oignons ? → 🟡 cookQuestion {text: oignons}
- combien de temps ça cuit ? → 🟡 cookQuestion {time: true}
- on met combien de farine ? → 🟡 cookQuestion {ingredient: farine}
- combien de sucre ? → 🟡 cookQuestion {ingredient: sucre}
- c'est pour combien de personnes ? → 🟡 cookQuestion {serves: true}
- on met le four à combien ? → 🟡 cookQuestion {oven: true}
- je mets quoi maintenant ? → 🟡 cookQuestion
- quelle quantité de lait ? → 🟡 cookQuestion {ingredient: lait}
- on peut remplacer le beurre ? → 🟡 cookQuestion {substitute: beurre}
- c'est quoi l'ingrédient suivant ? → 🟡 cookQuestion {ingredient: next}
- je mélange combien de temps ? → 🟡 cookQuestion {time: true}
- il faut couvrir ? → 🟡 cookQuestion {cover: true}
- je mets à feu doux ? → 🟡 cookQuestion {heat: true}
- on préchauffe à combien ? → 🟡 cookQuestion {oven: true}
- c'est cuit ? → 🟡 cookQuestion {done: true}
- combien de temps au four ? → 🟡 cookQuestion {oven: true}
- je peux préparer à l'avance ? → 🟡 cookQuestion {ahead: true}
- je peux congeler ? → 🟡 cookQuestion {freeze: true}
- il reste combien d'étapes ? → 🟡 cookQuestion {remaining: true}
- mets un minuteur pour cette étape → ✅ setTimer {step: true}
- mets un minuteur de 10 minutes → ✅ setTimer {number: 10, timeUnit: min}
- lance le minuteur de l'étape → 🟡 cookTimer {step: true}
- combien de temps l'étape ? → 🟡 cookQuestion {step: true}
- le minuteur est pour quoi ? → ✅ askTimers
- il reste combien de temps sur le minuteur ? → ✅ askTimers
- j'ai fini → ✅ cookFinish
- c'est terminé → ✅ cookFinish
- c'est fini → ✅ cookFinish
- on a fini → ✅ cookFinish
- recette terminée → ✅ cookFinish
- termine la recette → ✅ cookFinish
- fin de la recette → ✅ cookFinish
- c'est prêt ! → 🟡 cookFinish
- le plat est prêt → 🟡 cookFinish
- bon appétit → 🟡 cookFinish
- on passe à table → 🟡 cookFinish {serve: true}
- c'était bon → 🟡 cookFeedback {rating: positive}
- c'était délicieux → 🟡 cookFeedback {rating: positive}
- c'était pas terrible → 🟡 cookFeedback {rating: negative}
- note la recette 5 étoiles → 🟡 rateRecipe {stars: 5}
- enregistre ce plat dans les favoris → 🟡 favoriteRecipe
- ajoute le plat au menu de la semaine → 🟡 menuAdd {recipe: current}
- montre-moi le récapitulatif → 🟡 cookRecap
- c'était quoi déjà la recette ? → 🟡 cookRecap
- refais-moi cette recette → 🟡 startCooking {last: true}
- on la refera → 🟡 favoriteRecipe
- combien de temps en tout ? → 🟡 cookRecap {duration: true}
- arrête la cuisine → 🟡 stopCooking
- annule la recette → 🟡 stopCooking
- on arrête là → 🟡 stopCooking

## 25. Planification des repas & menus

> Matrice : menu de la semaine × jours × régimes/occasions × courses. Cible ≈ 110.

### Menu de la semaine & jours

- prépare le menu de la semaine → 🟡 menuPlan {week: true}
- fais le menu de la semaine → 🟡 menuPlan {week: true}
- propose un menu pour la semaine → 🟡 menuPlan {week: true}
- qu'est-ce qu'on mange cette semaine ? → 🟡 menuShow {week: true}
- c'est quoi le menu de la semaine ? → 🟡 menuShow {week: true}
- montre-moi le menu de la semaine → 🟡 menuShow {week: true}
- planifie les repas de la semaine → 🟡 menuPlan {week: true}
- organise les repas → 🟡 menuPlan {week: true}
- on mange quoi lundi ? → 🟡 menuShow {day: lundi}
- c'est quoi le repas de mardi ? → 🟡 menuShow {day: mardi}
- qu'est-ce qu'on mange demain ? → 🟡 menuShow {day: demain}
- mets des pâtes lundi → 🟡 menuAdd {day: lundi, text: pâtes}
- mets du poisson vendredi → 🟡 menuAdd {day: vendredi, text: poisson}
- planifie une pizza samedi → 🟡 menuAdd {day: samedi, text: pizza}
- remplace le repas de jeudi par un gratin → 🟡 menuReplace {day: jeudi, text: gratin}
- enlève le repas de mercredi → 🟡 menuRemove {day: mercredi}
- décale le menu → 🟡 menuMove
- refais le menu → 🟡 menuPlan {week: true}
- le menu me convient → 🟡 menuAccept
- change le menu, je n'aime pas → 🟡 menuPlan {week: true, retry: true}
- pas de viande cette semaine → 🟡 menuPlan {diet: vegetarian}
- menu végétarien cette semaine → 🟡 menuPlan {diet: vegetarian}
- menu léger → 🟡 menuPlan {diet: light}
- menu équilibré → 🟡 menuPlan {diet: balanced}
- menu de saison → 🟡 menuPlan {diet: seasonal}
- menu pas cher → 🟡 menuPlan {budget: low}
- menu pour la semaine prochaine → 🟡 menuPlan {week: next}
- menu du week-end → 🟡 menuPlan {when: weekend}
- prépare les repas des enfants → 🟡 menuPlan {for: enfants}
- fais une liste pour le menu → 🟡 menuToShopping
- génère la liste de courses du menu → 🟡 menuToShopping
- ajoute les ingrédients du menu aux courses → 🟡 menuToShopping
- on mange chez nous ce soir → 🟡 menuShow {when: soir}
- on a des invités samedi → 🟡 menuPlan {guests: true, day: samedi}
- prévois un menu pour 8 personnes → 🟡 menuPlan {guests: 8}
- menu pour un anniversaire → 🟡 menuPlan {occasion: anniversaire}
- menu pour un barbecue → 🟡 menuPlan {occasion: barbecue}
- menu pour Noël → 🟡 menuPlan {occasion: noel}
- ajoute un dessert au menu → 🟡 menuAdd {course: dessert}
- ajoute une entrée → 🟡 menuAdd {course: entree}
- enlève le dessert → 🟡 menuRemove {course: dessert}
- je cuisine quoi demain ? → 🟡 menuShow {day: demain}
- prévois un plat rapide mardi → 🟡 menuAdd {day: mardi, text: rapide}
- mets un plat à emporter vendredi → 🟡 menuAdd {day: vendredi, text: "à emporter"}
- prévois les restes lundi → 🟡 menuAdd {day: lundi, text: restes}
- menu zéro gaspillage → 🟡 menuPlan {leftovers: true}
- utilise ce qu'on a déjà → 🟡 menuPlan {fromFridge: true}
- propose deux idées de repas → 🟡 menuPlan {count: 2}
- donne-moi trois idées de plats → 🟡 recipeSuggest {count: 3}
- propose une idée de plat léger → 🟡 recipeSuggest {light: true}
- propose une idée de plat d'hiver → 🟡 recipeSuggest {season: hiver}

### Courses, repas, restaurants

- fais les courses pour le menu → 🟡 menuToShopping
- ajoute tout le menu aux courses → 🟡 menuToShopping
- prépare la liste du menu → 🟡 menuToShopping
- liste ce qu'il faut pour le menu → 🟡 menuToShopping
- on a tout pour le menu ? → 🟡 menuCheck
- qu'est-ce qu'il manque pour le menu ? → 🟡 menuCheck {missing: true}
- est-ce que j'ai tout pour cuisiner cette semaine ? → 🟡 menuCheck {missing: true}
- ajoute ce qui manque pour le menu → 🟡 menuToShopping {missing: true}
- combien de repas prévus ? → 🟡 menuShow {count: true}
- on mange dehors ce soir → 🟡 menuRemove {day: today}
- annule le repas de ce soir → 🟡 menuRemove {day: today}
- on est invités demain → 🟡 menuRemove {day: demain}
- je n'ai pas envie de cuisiner → 🟡 recipeSuggest {fast: true}
- un truc vite fait → 🟡 recipeSuggest {fast: true}
- quelque chose de simple ce soir → 🟡 recipeSuggest {fast: true}
- on commande à manger → ⚪ foodDelivery
- commande une pizza → ⚪ foodDelivery {type: pizza}
- commande des sushis → ⚪ foodDelivery {type: sushis}
- commande indien → ⚪ foodDelivery {type: indien}
- qu'est-ce qu'on peut commander ? → ⚪ foodDelivery {suggest: true}
- réserve une table au restaurant → ⚪ restaurant {book: true}
- réserve pour deux ce soir → ⚪ restaurant {guests: 2, when: soir}
- annule la réservation → ⚪ restaurant {cancel: true}
- trouve un restaurant italien → ⚪ restaurant {type: italien}
- on mange chez Léa → 🟡 menuRemove {day: today}
- prévois un pique-nique samedi → 🟡 menuAdd {day: samedi, text: "pique-nique"}
- prépare la lunchbox de Tom → 🟡 menuAdd {user: Tom, course: lunchbox}
- qu'est-ce que je mets dans la lunchbox ? → 🟡 recipeSuggest {lunchbox: true}
- idée de repas à emporter → 🟡 recipeSuggest {takeaway: true}
- prévois un goûter pour les enfants → 🟡 menuAdd {course: gouter}
- fais une liste de courses pour la semaine → 🟡 shoppingPlan {week: true}
- prévois les repas jusqu'à vendredi → 🟡 menuPlan {until: vendredi}
- qu'est-ce qu'on a mangé hier ? → 🟡 menuHistory {day: hier}
- montre-moi les menus passés → 🟡 menuHistory
- on a bien mangé cette semaine ? → 🟡 menuHistory {week: true}

## 26. Frigo, placard, restes

> Matrice : inventaire × « est-ce qu'on a » × péremption/anti-gaspi × congélateur.
> Cible ≈ 100.

### Inventaire du frigo, du placard, du congélateur

- qu'est-ce qu'il y a dans le frigo ? → 🟡 inventory {frigo}
- montre-moi le contenu du frigo → 🟡 inventory {frigo}
- qu'est-ce qu'on a dans le frigo ? → 🟡 inventory {frigo}
- regarde ce qu'il y a dans le frigo → 🟡 add-camera-items-to-shopping {frigo}
- qu'est-ce qu'il y a dans le placard ? → 🟡 inventory {placard}
- qu'est-ce qu'on a dans le placard ? → 🟡 inventory {placard}
- qu'est-ce qu'il y a dans le congélateur ? → 🟡 inventory {congelateur}
- est-ce qu'on a du beurre ? → 🟡 inventory {query: beurre}
- est-ce qu'il reste du lait ? → 🟡 inventory {query: lait}
- on a encore des œufs ? → 🟡 inventory {query: œufs}
- il reste des pâtes ? → 🟡 inventory {query: pâtes}
- il me reste du riz ? → 🟡 inventory {query: riz}
- est-ce qu'on a de la crème ? → 🟡 inventory {query: crème}
- est-ce qu'on a tout pour la quiche ? → 🟡 inventory {recipe: quiche}
- on a de quoi faire un gâteau ? → 🟡 inventory {recipe: gâteau}
- qu'est-ce qu'on a comme légumes ? → 🟡 inventory {category: légumes}
- qu'est-ce qu'on a comme fruits ? → 🟡 inventory {category: fruits}
- qu'est-ce qu'on a comme viande ? → 🟡 inventory {category: viande}
- qu'est-ce qu'on a comme boissons ? → 🟡 inventory {category: boissons}
- il y a combien de lait ? → 🟡 inventory {query: lait, quantity: true}
- combien d'œufs il reste ? → 🟡 inventory {query: œufs, quantity: true}
- il reste combien de beurre ? → 🟡 inventory {query: beurre, quantity: true}
- mets à jour l'inventaire du frigo → 🟡 inventoryUpdate {frigo}
- ajoute du lait à l'inventaire → 🟡 inventoryUpdate {add: lait}
- j'ai acheté des tomates → 🟡 inventoryUpdate {add: tomates}
- enlève le lait de l'inventaire → 🟡 inventoryUpdate {remove: lait}
- j'ai fini le beurre → 🟡 inventoryUpdate {remove: beurre}
- le lait est périmé → 🟡 inventoryUpdate {remove: lait, reason: perime}
- ajoute tout ce que je viens d'acheter → 🟡 inventoryUpdate {fromShopping: true}
- regarde le frigo et mets-le à jour → 🟡 add-camera-items-to-shopping {frigo}
- fais l'inventaire du placard → 🟡 inventoryUpdate {placard}
- l'inventaire est à jour ? → 🟡 inventory {upToDate: true}

### Péremption, restes, congélateur

- qu'est-ce qui périme bientôt ? → 🟡 expiry
- qu'est-ce qui est périmé ? → 🟡 expiry {expired: true}
- quel produit va bientôt périmer ? → 🟡 expiry
- la date du lait ? → 🟡 expiry {query: lait}
- le yaourt est encore bon ? → 🟡 expiry {query: yaourt}
- il est périmé depuis quand ? → 🟡 expiry {query: true}
- jette ce qui est périmé → 🟡 expiry {action: discard}
- note ce qui périme demain → 🟡 expiry {when: demain}
- préviens-moi quand le lait périme → 🟡 alert {expiry: lait}
- qu'est-ce qu'il faut manger en premier ? → 🟡 expiry {priority: true}
- propose un plat avec ce qui périme → 🟡 recipeSuggest {expiring: true}
- qu'est-ce qu'on fait des restes ? → 🟡 recipeSuggest {leftovers: true}
- il reste du poulet, je fais quoi ? → 🟡 recipeSuggest {leftovers: poulet}
- propose une recette avec les restes → 🟡 recipeSuggest {leftovers: true}
- garde les restes pour demain → 🟡 leftovers {save: true}
- note les restes du repas → 🟡 leftovers {add: true}
- qu'est-ce qu'il y a comme restes ? → 🟡 leftovers {list: true}
- il y a du gratin qui reste → 🟡 leftovers {add: gratin}
- réchauffe les restes → 🟡 appliance {"micro-ondes"}
- combien de temps je peux garder ça ? → 🟡 expiry {conservation: true}
- le poulet est encore bon ? → 🟡 expiry {query: poulet}
- je peux manger ça ? → 🟡 expiry {query: true}
- il est ouvert depuis quand ? → 🟡 expiry {query: true}
- la crème date de quand ? → 🟡 expiry {query: crème}
- range les courses et note les dates → 🟡 inventoryUpdate {dates: true}
- ajoute les dates de péremption → 🟡 inventoryUpdate {dates: true}
- note la date du lait → 🟡 inventoryUpdate {query: lait, date: true}
- trie le frigo par date → 🟡 inventory {sort: expiry}
- qu'est-ce que je peux congeler ? → 🟡 freezer {freezable: true}
- décongèle le poulet → 🟡 appliance {four, defrost: true}
- le congélateur est plein ? → 🟡 inventory {congelateur, full: true}
- combien de place dans le congélateur ? → 🟡 inventory {congelateur, space: true}
- note qu'on a congelé des lasagnes → 🟡 inventoryUpdate {add: lasagnes, congelateur: true}
- sors les lasagnes du congélateur → 🟡 inventoryUpdate {remove: lasagnes, congelateur: true}

## 27. Scan / documents

> Matrice : lire un scan × types de documents × actions (recettes, agenda, contacts) ×
> rangement. Cible ≈ 150.

### Lire un scan

- lis le dernier document → ✅ readLastScan
- lis le dernier scan → ✅ readLastScan
- lis-moi le dernier document → ✅ readLastScan
- dernier document scanné → ✅ readLastScan
- dernier scan → ✅ readLastScan
- qu'est-ce que j'ai scanné ? → ✅ readLastScan
- le document que j'ai scanné → ✅ readLastScan
- montre-moi le dernier document → ✅ readLastScan
- lis-moi ce que j'ai scanné → ✅ readLastScan
- c'était quoi le dernier scan ? → ✅ readLastScan
- lis le document de tout à l'heure → ✅ readLastScan
- lis le scan d'hier → 🟡 readScan {when: hier}
- lis-moi le document de ce matin → 🟡 readScan {when: matin}
- qu'est-ce que tu as lu ? → ✅ readLastScan
- résume le document → 🟡 readScan {summary: true}
- c'est quoi ce document ? → ✅ readLastScan
- quel type de document ? → 🟡 readScan {type: true}
- lis-moi la recette scannée → 🟡 readScan {type: recipe}
- lis-moi l'ordonnance → 🟡 readScan {type: ordonnance}
- lis-moi la facture → 🟡 readScan {type: facture}
- lis-moi la carte → 🟡 readScan {type: carte}
- lis-moi le courrier → 🟡 readScan {type: courrier}
- montre-moi l'image du scan → 🟡 display {scan}
- affiche le document → 🟡 display {scan}
- envoie-moi le scan → 🟡 shareScan
- renvoie-moi le document → 🟡 shareScan
- imprime le scan → ⚪ print {scan}
- supprime le dernier scan → 🟡 removeScan {last: true}
- efface ce document → 🟡 removeScan
- jette le scan → 🟡 removeScan
- garde le document → 🟡 keepScan
- re-scanne le document → 🟡 rescan {last: true}
- relis le document → 🟡 rescan {last: true}
- relis-le en tant que recette → 🟡 rescan {type: recipe}
- relis-le en tant que facture → 🟡 rescan {type: facture}
- relis-le en tant que document → 🟡 rescan {type: generic}
- c'est pas le bon type → 🟡 rescan {type: true}
- montre-moi tous mes scans → 🟡 listScans
- quels documents j'ai scannés ? → 🟡 listScans
- montre-moi les scans de la semaine → 🟡 listScans {when: semaine}
- combien de documents j'ai scannés ? → 🟡 listScans {count: true}
- le scan est prêt ? → ✅ readLastScan
- c'est encore en cours ? → ✅ readLastScan
- ça n'a pas marché, réessaie → 🟡 rescan {retry: true}
- le document est illisible → 🟡 rescan {retry: true}

### Types de documents & actions

- scanne cette recette → 🟡 scanDocument {type: recipe}
- scanne ce document → 🟡 scanDocument {type: generic}
- scanne cette facture → 🟡 scanDocument {type: facture}
- scanne cette ordonnance → 🟡 scanDocument {type: ordonnance}
- scanne ce ticket de caisse → 🟡 scanDocument {type: ticket}
- scanne cette carte de visite → 🟡 scanDocument {type: carte}
- scanne ce courrier → 🟡 scanDocument {type: courrier}
- scanne cette étiquette → 🟡 scanDocument {type: etiquette}
- scanne cette liste de courses → 🟡 scanDocument {type: liste}
- scanne ce menu → 🟡 scanDocument {type: menu}
- scanne ce mode d'emploi → 🟡 scanDocument {type: notice}
- scanne cette notice → 🟡 scanDocument {type: notice}
- scanne cet article → 🟡 scanDocument {type: article}
- scanne ce livre → 🟡 scanDocument {type: livre}
- scanne cette étiquette de vin → 🟡 scanDocument {type: vin}
- scanne cette plante → 🟡 scanDocument {type: plante}
- scanne ce code-barres → 🟡 scanDocument {type: barcode}
- scanne ce QR code → 🟡 scanDocument {type: qrcode}
- prends une photo du document → 🟡 scanDocument
- photographie cette page → 🟡 scanDocument {type: page}
- photographie la recette → 🟡 scanDocument {type: recipe}
- lis cette facture → 🟡 scanDocument {type: facture}
- lis ce ticket → 🟡 scanDocument {type: ticket}
- lis cette ordonnance → 🟡 scanDocument {type: ordonnance}
- ajoute la recette à mes recettes → ✅ saveScanToRecipes
- ajoute la recette dans mes recettes → ✅ saveScanToRecipes
- mets la recette dans mes recettes → ✅ saveScanToRecipes
- enregistre la recette → ✅ saveScanToRecipes
- enregistre la dernière recette → ✅ saveScanToRecipes
- sauvegarde la recette → ✅ saveScanToRecipes
- garde la recette → ✅ saveScanToRecipes
- ajoute le document à mes recettes → ✅ saveScanToRecipes
- enregistre la recette scannée → ✅ saveScanToRecipes
- ajoute les ingrédients du scan aux courses → 🟡 scanToShopping
- mets les ingrédients de la recette scannée sur la liste → 🟡 scanToShopping
- la recette scannée est déjà enregistrée ? → 🟡 findRecipeByScan
- ouvre la recette enregistrée → 🟡 findRecipeByScan {open: true}
- ajoute la facture aux dépenses → 🟡 scanAction {facture, addExpense}
- enregistre la dépense → 🟡 scanAction {facture, addExpense}
- ajoute le rendez-vous à l'agenda → 🟡 scanAction {ordonnance, addEvent}
- mets le rendez-vous dans l'agenda → 🟡 scanAction {ordonnance, addEvent}
- ajoute le contact → 🟡 scanAction {carte, addContact}
- enregistre le contact → 🟡 scanAction {carte, addContact}
- ajoute à la liste de courses → 🟡 scanAction {liste, addShopping}
- note la garantie → 🟡 scanAction {facture, warranty}
- rappelle-moi la date de la facture → 🟡 scanAction {facture, reminder}
- résume-moi la notice → 🟡 scanAction {notice, summary}

### Documents avancés : classement, recherche, extraction

- classe ce document → 🟡 classifyScan
- quel type de document c'est ? → 🟡 classifyScan
- c'est une facture ou une ordonnance ? → 🟡 classifyScan
- range le scan dans les factures → 🟡 scanAction {move: factures}
- classe-le dans les recettes → 🟡 scanAction {move: recipes}
- crée un dossier pour les factures → 🟡 folder {create: factures}
- mets les scans dans des dossiers → 🟡 folder {organize: true}
- retrouve la facture d'électricité → 🟡 searchScans {query: "facture électricité"}
- retrouve l'ordonnance de Tom → 🟡 searchScans {query: "ordonnance Tom"}
- cherche dans mes scans → 🟡 searchScans {query: true}
- cherche le document avec le mot « impôts » → 🟡 searchScans {query: impots}
- quand ai-je scanné cette facture ? → 🟡 scanHistory {query: facture}
- montre-moi les scans du mois → 🟡 listScans {when: mois}
- exporte tous les scans → ⚪ export {scans}
- sauvegarde les scans dans le cloud → ⚪ backup {scans}
- partage le scan avec le comptable → 🟡 shareScan {with: comptable}
- envoie la facture par mail → 🟡 shareScan {channel: email}
- garde la facture 10 ans → 🟡 retention {facture, years: 10}
- efface les vieux scans → 🟡 cleanup {scans, old: true}
- combien de place prennent les scans ? → ⚪ storage {scans}
- alerte quand une facture arrive → 🟡 alert {scan: facture}
- note la date limite de l'ordonnance → 🟡 scanAction {ordonnance, deadline}
- rappelle-moi de renouveler l'ordonnance → 🟡 reminder {text: "renouveler l'ordonnance"}
- extrait le montant de la facture → 🟡 scanExtract {facture, amount}
- extrait la date → 🟡 scanExtract {date}
- extrait les lignes du ticket → 🟡 scanExtract {ticket, lines}
- additionne les montants du ticket → 🟡 scanExtract {ticket, total}
- vérifie les quantités de la facture → 🟡 scanExtract {facture, quantities}
- compare la facture au devis → ⚪ compare {facture, devis}
- mets la facture dans le dossier impôts → 🟡 scanAction {move: impots}
- préviens-moi si le montant dépasse 100 → 🟡 alert {scan: facture, above: 100}
- classe automatiquement les nouveaux scans → 🟡 autoClassify {scans}
- active le classement automatique → 🟡 autoClassify {on: true}

## 28. Courrier, colis, livraisons, messages

> Matrice : courrier/colis × suivi de commande × messages/annonces × alertes. Cible ≈ 70.

### Courrier, colis, livraisons

- est-ce que j'ai du courrier ? → 🟡 mail
- il y a du courrier aujourd'hui ? → 🟡 mail
- qu'est-ce que j'ai reçu ? → 🟡 mail
- y a-t-il des lettres ? → 🟡 mail
- il y a un colis ? → 🟡 packages
- j'attends un colis → 🟡 packages {track: true}
- où est mon colis ? → 🟡 packages {track: true}
- suis mon colis → 🟡 packages {track: true}
- le colis est arrivé ? → 🟡 packages {status: true}
- quand arrive le colis ? → 🟡 packages {eta: true}
- préviens-moi quand le colis arrive → 🟡 alert {package: true}
- le facteur est passé ? → 🟡 mail {postman: true}
- préviens-moi si le facteur passe → 🟡 alert {postman: true}
- le livreur est passé ? → 🟡 packages {delivery: true}
- il y a eu une livraison ? → 🟡 packages {delivery: true}
- regarde l'entrée, un colis est peut-être arrivé → 🟡 describe-camera {entrée}
- ouvre au livreur → 🟡 openDevice {portail}
- ouvre le portail au facteur → 🟡 openDevice {portail}
- rappelle-moi de récupérer le colis → 🟡 reminder {text: colis}
- relance la livraison → 🟡 packages {reschedule: true}
- change l'adresse de livraison → ⚪ delivery {address: true}
- où en est ma commande ? → 🟡 order {track: true}
- suis ma commande → 🟡 order {track: true}
- la commande est expédiée ? → 🟡 order {status: true}
- quand arrive la commande ? → 🟡 order {eta: true}
- préviens-moi quand la commande est livrée → 🟡 alert {order: delivered}
- annule la commande → ⚪ order {cancel: true}
- retourne le colis → ⚪ order {return: true}
- note le numéro de suivi → 🟡 note {text: "numéro de suivi"}
- donne-moi le numéro de suivi → 🟡 order {tracking: true}
- il y a un avis de passage ? → 🟡 mail {notice: true}
- je dois aller chercher un colis → 🟡 reminder {text: "chercher le colis"}
- le colis est en point relais → 🟡 packages {relay: true}
- préviens-moi si un colis est laissé devant la porte → 🟡 alert {package: true, door: true}

### Messages, annonces, notifications

- préviens-moi quand quelqu'un arrive → 🟡 alert {arrival: true}
- préviens Marc que je rentre → 🟡 notify {to: Marc}
- envoie un message à Léa → 🟡 message {to: Léa}
- dis à Marc que le dîner est prêt → 🟡 notify {to: Marc}
- annonce à tout le monde que c'est prêt → 🟡 announce
- préviens les enfants que c'est l'heure → 🟡 announce {target: enfants}
- appelle tout le monde à table → 🟡 announce
- envoie une notification sur mon téléphone → 🟡 send-notification {type: push}
- envoie-moi un rappel par message → 🟡 send-notification {type: push}
- envoie un mail → 🟡 send-notification {type: email}
- envoie un email à l'école → ⚪ message {canal: email}
- préviens-moi si quelqu'un sonne → 🟡 alert {doorbell: true}
- préviens-moi si la porte s'ouvre → 🟡 alert {door: true}
- préviens-moi si un enfant rentre → 🟡 alert {user: enfants}
- préviens-moi si Zoé sort → 🟡 alert {user: Zoé, door: true}
- préviens-moi si quelqu'un entre dans le jardin → 🟡 alert {zone: jardin}
- alerte si le détecteur sonne → 🟡 alert {sensor: true}
- préviens-moi en cas de problème → 🟡 alert {all: true}
- envoie une alerte à toute la famille → 🟡 alert {group: famille}
- mets une annonce dans le salon → 🟡 announce {room: salon}
- mets une annonce sur tous les écrans → 🟡 announce {all: true}
- affiche un message sur l'écran → 🟡 display {message}
- affiche « dîner prêt » sur l'écho → 🟡 display {message: "dîner prêt"}
- mets un message sur la cuisine → 🟡 display {message, cuisine}
- diffuse un message vocal → 🟡 announce
- appelle les enfants par haut-parleur → 🟡 announce {target: enfants}
- préviens la maison que je pars → 🟡 announce
- envoie le message à Léa et Marc → 🟡 message {to: [Léa, Marc]}
- réponds à Marc → 🟡 message {reply: Marc}
- réponds « j'arrive » → 🟡 message {text: "j'arrive"}
- lis-moi les messages → 🟡 messages {read: true}
- est-ce que j'ai des messages ? → 🟡 messages
- qui m'a écrit ? → 🟡 messages
- j'ai un appel manqué ? → 🟡 calls
- préviens-moi si on m'appelle → 🟡 alert {call: true}

## 29. Énergie, factures, budget

> Matrice : consommation × production × économies × factures/abonnements × budget.
> Cible ≈ 90.

### Consommation & production

- quelle est ma consommation d'électricité ? → ⚪ energy
- combien je consomme d'électricité ? → ⚪ energy
- quelle est ma consommation aujourd'hui ? → ⚪ energy {when: today}
- combien j'ai consommé cette semaine ? → ⚪ energy {when: semaine}
- combien j'ai consommé ce mois ? → ⚪ energy {when: mois}
- quelle est ma consommation en direct ? → ⚪ energy {live: true}
- je consomme combien en ce moment ? → ⚪ energy {live: true}
- qu'est-ce qui consomme le plus ? → ⚪ energy {top: true}
- quel appareil consomme le plus ? → ⚪ energy {top: true}
- montre-moi la consommation par appareil → ⚪ energy {byDevice: true}
- quelle est ma production solaire ? → ⚪ solar
- combien produisent les panneaux ? → ⚪ solar
- j'injecte combien dans le réseau ? → ⚪ solar {export: true}
- quelle est ma consommation d'eau ? → ⚪ water {consumption: true}
- combien d'eau j'ai utilisée ? → ⚪ water {consumption: true}
- quelle est ma consommation de gaz ? → ⚪ gas
- la consommation est élevée aujourd'hui ? → ⚪ energy {alert: high}
- préviens-moi si je consomme trop → ⚪ alert {energy: high}
- préviens-moi si la consommation dépasse un seuil → ⚪ alert {energy: threshold}
- compare ma consommation à hier → ⚪ energy {compare: hier}
- compare à l'année dernière → ⚪ energy {compare: year}
- pourquoi j'ai consommé plus ? → ⚪ energy {explain: true}
- qu'est-ce qui a consommé cette nuit ? → ⚪ energy {when: nuit}
- combien consomme le chauffage ? → ⚪ energy {chauffage: true}
- combien consomme la clim ? → ⚪ energy {clim: true}
- combien consomme le ballon d'eau chaude ? → ⚪ energy {ballon: true}
- éteins ce qui consomme trop → ⚪ energy {reduce: true}
- baisse ma consommation → ⚪ energy {reduce: true}
- passe en mode économie d'énergie → 🟡 setScene {eco}
- coupe les veilles → 🟡 turnOffDevice {standby: true}
- éteins les appareils en veille → 🟡 turnOffDevice {standby: true}
- coupe tout ce qui ne sert pas → 🟡 turnOffDevice {idle: true}
- mets le chauffage en éco pour économiser → 🟡 setPreset {eco}
- réduis la consommation la nuit → 🟡 schedule {eco, nuit}
- montre-moi le graphique de consommation → 🟡 display {energy}
- affiche la consommation sur l'écran → 🟡 display {energy}
- préviens-moi si le ballon d'eau chaude consomme trop → ⚪ alert {energy: ballon}
- la batterie est chargée à combien ? → ⚪ battery {level: true}
- je suis en autoconsommation ? → ⚪ solar {self: true}
- est-ce que les panneaux produisent ? → ⚪ solar {status: true}
- combien j'ai économisé ? → ⚪ energy {savings: true}
- montre-moi l'historique de consommation → ⚪ energy {history: true}
- quelle est ma consommation en euros ? → ⚪ energy {cost: true}
- combien ça me coûte par jour ? → ⚪ energy {cost: day}

### Factures, abonnements, budget

- c'est quand la prochaine facture ? → ⚪ bills
- quand est la facture d'électricité ? → ⚪ bills {type: electricite}
- rappelle-moi de payer la facture → 🟡 reminder {text: "payer la facture"}
- la facture est payée ? → ⚪ bills {paid: true}
- marque la facture comme payée → ⚪ bills {markPaid: true}
- combien est la facture d'électricité ? → ⚪ bills {type: electricite, amount: true}
- quelle est la facture la plus élevée ? → ⚪ bills {top: true}
- montre-moi mes factures → ⚪ bills {list: true}
- combien je paye par mois ? → ⚪ bills {monthly: true}
- quel est mon budget mensuel ? → ⚪ budget {monthly: true}
- combien j'ai dépensé ce mois ? → ⚪ budget {month: true}
- où est passé mon argent ? → ⚪ budget {categories: true}
- montre-moi mes dépenses → ⚪ budget {list: true}
- combien pour les courses ? → ⚪ budget {category: courses}
- combien pour l'énergie ? → ⚪ budget {category: energie}
- je dépasse le budget ? → ⚪ budget {alert: over}
- préviens-moi si je dépasse le budget → ⚪ alert {budget: over}
- mets un budget de 400 euros pour les courses → ⚪ budget {set: 400, category: courses}
- combien il me reste ce mois ? → ⚪ budget {remaining: true}
- ajoute la facture d'électricité aux dépenses → ⚪ budget {add: electricite}
- note le montant de la facture → ⚪ bills {amount: true}
- la facture a augmenté ? → ⚪ bills {compare: true}
- pourquoi la facture est plus élevée ? → ⚪ bills {explain: true}
- je paye combien pour l'eau ? → ⚪ bills {type: eau}
- je paye combien pour internet ? → ⚪ bills {type: internet}
- quand se termine l'abonnement ? → ⚪ subscription {end: true}
- rappelle-moi de résilier → 🟡 reminder {text: résilier}
- combien coûte l'abonnement ? → ⚪ subscription {cost: true}
- la facture de gaz est arrivée ? → ⚪ bills {type: gaz, received: true}
- préviens-moi quand une facture arrive → 🟡 alert {bill: received}
- classe les factures → 🟡 scanAction {facture, move: factures}
- totalise les factures de l'année → ⚪ bills {year: true}
- compare les factures d'une année sur l'autre → ⚪ bills {compare: year}
- mets la facture dans le dossier impôts → 🟡 scanAction {facture, move: impots}
- combien j'ai de factures en retard ? → ⚪ bills {overdue: true}
- paye la facture automatiquement → ⚪ bills {autopay: true}
- désactive le prélèvement automatique → ⚪ bills {autopay: false}
- l'abonnement est-il renouvelé ? → ⚪ subscription {renewal: true}
- annule l'abonnement → ⚪ subscription {cancel: true}
- combien j'économiserais ? → ⚪ budget {savings: true}
- fais-moi un point budget → ⚪ budget {summary: true}
- résume mes finances du mois → ⚪ budget {summary: true}
- mets le budget sur l'écran → 🟡 display {budget}
- rappelle-moi de faire le budget → 🟡 reminder {text: "faire le budget"}

---

# Bloc E — Famille & personnes

## 30. Profils, reconnaissance vocale, multi-utilisateurs

> Matrice : enregistrer/identifier × profils par personne × préférences × contrôle
> parental. Cible ≈ 90.

### Profil vocal & identification

- configure mon profil → ✅ configureProfile
- configurer mon profil → ✅ configureProfile
- enregistre ma voix → ✅ configureProfile
- enregistrer ma voix → ✅ configureProfile
- enregistre mon profil → ✅ configureProfile
- enregistrer mon profil → ✅ configureProfile
- crée mon profil → ✅ configureProfile
- ajoute mon profil → ✅ configureProfile
- je veux enregistrer ma voix → ✅ configureProfile
- apprends à me reconnaître → 🟡 configureProfile
- fais l'enregistrement de ma voix → 🟡 configureProfile
- recommence mon profil → 🟡 configureProfile {redo: true}
- refais mon profil vocal → 🟡 configureProfile {redo: true}
- je veux changer ma voix → 🟡 configureProfile {redo: true}
- c'est qui qui parle ? → ✅ whoAmI
- tu me reconnais ? → ✅ whoAmI
- qui suis-je ? → ✅ whoAmI
- tu sais qui je suis ? → ✅ whoAmI
- je suis qui ? → ✅ whoAmI
- c'est moi → 🟡 whoAmI
- c'est Marc → 🟡 identify {user: Marc}
- c'est Léa qui parle → 🟡 identify {user: Léa}
- identifie-moi → 🟡 whoAmI
- qui parle à la cuisine ? → 🟡 whoAmI {room: cuisine}
- ajoute un profil pour Marc → 🟡 createProfile {user: Marc}
- crée le profil de Léa → 🟡 createProfile {user: Léa}
- enregistre la voix de Tom → 🟡 createProfile {user: Tom}
- enregistre la voix de Zoé → 🟡 createProfile {user: Zoé}
- supprime le profil de Marc → 🟡 removeProfile {user: Marc}
- change mon nom → 🟡 editProfile {name: true}
- je m'appelle Léa → 🟡 editProfile {name: Léa}
- appelle-moi Marc → 🟡 editProfile {name: Marc}
- quel est mon profil ? → 🟡 showProfile
- montre-moi mon profil → 🟡 showProfile
- quels profils existent ? → 🟡 listProfiles
- combien de profils ? → 🟡 listProfiles {count: true}
- qui est reconnu ? → 🟡 listProfiles
- active la reconnaissance vocale → 🟡 setRecognition {on: true}
- désactive la reconnaissance vocale → 🟡 setRecognition {on: false}
- la reconnaissance ne marche pas → 🟡 troubleshoot {recognition}
- tu ne me reconnais pas → 🟡 troubleshoot {recognition}
- réessaie de me reconnaître → 🟡 whoAmI {retry: true}
- parle à Marc → 🟡 addressUser {user: Marc}

### Multi-utilisateurs, préférences, contrôle parental

- rappelle-moi mon réveil → 🟡 alarm {user: current}
- quel est mon réveil ? → 🟡 alarm {user: current}
- c'est quoi les réveils de Tom ? → 🟡 alarm {user: Tom}
- mes préférences → 🟡 preferences {user: current}
- montre-moi mes préférences → 🟡 preferences {user: current}
- j'aime le jazz → 🟡 preference {add: "j'aime le jazz"}
- je préfère 21 degrés → 🟡 preference {add: "21 degrés"}
- ma température préférée c'est 21 → 🟡 preference {add: "21 degrés"}
- je n'aime pas trop fort → 🟡 preference {add: "son modéré"}
- Léa aime 22 degrés → 🟡 preference {user: Léa, add: "22 degrés"}
- Marc préfère le rock → 🟡 preference {user: Marc, add: rock}
- Tom aime les dessins animés → 🟡 preference {user: Tom, add: "dessins animés"}
- Zoé aime les comptines → 🟡 preference {user: Zoé, add: comptines}
- mets mes réglages préférés → 🟡 applyPreferences {user: current}
- mets le salon à ma température → 🟡 applyPreferences {user: current, room: salon}
- mets la musique que j'aime → 🟡 playMusic {user: current}
- mets la playlist de Marc → 🟡 playMusic {user: Marc}
- quelle est ma chanson préférée ? → 🟡 preferences {query: musique}
- qui aime quoi à la maison ? → 🟡 preferences {all: true}
- applique les préférences de Léa → 🟡 applyPreferences {user: Léa}
- change de profil → 🟡 switchProfile
- passe sur mon profil → 🟡 switchProfile {user: current}
- c'est le tour de Marc → 🟡 switchProfile {user: Marc}
- adapte le volume selon la personne → 🟡 setRecognition {adaptive: true}
- mets les réglages des enfants → 🟡 applyPreferences {user: enfants}
- mode enfant → 🟡 setScene {enfant}
- restreins l'accès des enfants → 🟡 parentalControl {on: true}
- active le contrôle parental → 🟡 parentalControl {on: true}
- bloque les contenus adultes → 🟡 parentalControl {block: adulte}
- limite le temps d'écran de Tom → 🟡 parentalControl {user: Tom, limit: true}
- désactive le contrôle parental → 🟡 parentalControl {on: false}
- autorise Zoé à tout → 🟡 parentalControl {user: Zoé, allow: all}
- préviens-moi si Tom regarde trop la télé → 🟡 alert {user: Tom, tv: limit}
- donne accès à la musique pour Tom → 🟡 parentalControl {user: Tom, allow: musique}
- le mode invité est activé ? → 🟡 guestMode {status: true}
- active le mode invité → 🟡 guestMode {on: true}
- désactive le mode invité → 🟡 guestMode {on: false}
- les invités peuvent allumer les lumières → 🟡 guestMode {allow: light}
- limite ce que peuvent faire les invités → 🟡 guestMode {restrict: true}
- quel profil est actif ? → 🟡 showProfile {active: true}
- change mon avatar → 🟡 editProfile {avatar: true}

## 31. Mémoire & préférences

> Matrice : retenir/oublier × consulter × préférences/habitudes × appliquer. Cible ≈ 110.

### Retenir, oublier, consulter

- retiens que je n'aime pas les olives → ✅ remember {text: "je n'aime pas les olives"}
- souviens-toi que le code du portail est 1234 → ✅ remember {text: "code portail 1234"}
- rappelle-toi que j'ai rendez-vous jeudi → ✅ remember {text: "rendez-vous jeudi"}
- note que Zoé est allergique aux noix → ✅ remember {text: "Zoé allergique aux noix"}
- retiens que Marc aime le rock → ✅ remember {text: "Marc aime le rock"}
- retiens que j'aime 21 degrés → ✅ remember {text: "21 degrés"}
- retiens que la poubelle sort le mardi → ✅ remember {text: "poubelle mardi"}
- retiens que le wifi s'appelle Charlie → ✅ remember {text: "wifi Charlie"}
- note que le garage ferme mal → ✅ remember {text: "garage ferme mal"}
- retiens que j'ai un chien → ✅ remember {text: "j'ai un chien"}
- souviens-toi de mon anniversaire → ✅ remember {text: anniversaire}
- note l'anniversaire de Marc le 12 mars → ✅ remember {text: "anniversaire Marc 12 mars"}
- retiens que Tom a piscine le mercredi → ✅ remember {text: "Tom piscine mercredi"}
- retiens qu'on est 4 à la maison → ✅ remember {text: "4 personnes"}
- retiens que j'aime la musique douce → ✅ remember {text: "musique douce"}
- note que le frigo fait du bruit → ✅ remember {text: "frigo bruit"}
- note que la clim fuit → ✅ remember {text: "clim fuit"}
- retiens que je suis végétarien → ✅ remember {text: végétarien}
- retiens que je n'aime pas le poisson → ✅ remember {text: "pas de poisson"}
- note que Marc travaille le samedi → ✅ remember {text: "Marc travaille samedi"}
- retiens la date de la réunion → ✅ remember {text: réunion}
- souviens-toi que je rentre tard lundi → ✅ remember {text: "rentre tard lundi"}
- note le nom du plombier → ✅ remember {text: plombier}
- retiens le code de l'alarme → ✅ remember {text: "code alarme"}
- efface ma mémoire → ✅ forgetMemory
- vide ma mémoire → ✅ forgetMemory
- oublie tout ce que tu sais → ✅ forgetMemory
- oublie tout ce que je t'ai dit → ✅ forgetMemory
- efface ce que tu sais sur moi → ✅ forgetMemory
- oublie que je n'aime pas les olives → ✅ forgetMemory {text: olives}
- efface l'anniversaire de Marc → ✅ forgetMemory {text: "anniversaire Marc"}
- supprime cette information → ✅ forgetMemory {text: true}
- oublie le code du portail → ✅ forgetMemory {text: "code portail"}
- efface les préférences de Marc → 🟡 forgetMemory {user: Marc}
- remets ma mémoire à zéro → ✅ forgetMemory
- ne retiens plus rien → 🟡 memory {disable: true}
- arrête de mémoriser → 🟡 memory {disable: true}
- réactive la mémoire → 🟡 memory {disable: false}
- qu'est-ce que tu sais sur moi ? → 🟡 memory {show: true}
- qu'est-ce que tu as retenu ? → 🟡 memory {show: true}
- montre-moi ta mémoire → 🟡 memory {show: true}
- qu'est-ce que tu sais sur la maison ? → 🟡 memory {show: true}
- qu'est-ce que tu sais sur Zoé ? → 🟡 memory {user: Zoé, show: true}
- liste tout ce que tu sais → 🟡 memory {show: true}
- corrige ce que tu sais sur moi → 🟡 memory {edit: true}

### Préférences & habitudes

- retiens ma température préférée → 🟡 preference {add: temperature}
- ma température préférée c'est 21 → 🟡 preference {add: "21 degrés"}
- je préfère 21 dans le salon → 🟡 preference {room: salon, temp: 21}
- retiens que j'aime 21 degrés → 🟡 preference {add: "21 degrés"}
- j'aime quand il fait frais la nuit → 🟡 preference {add: "frais la nuit"}
- je préfère la lumière tamisée → 🟡 preference {add: "lumière tamisée"}
- je n'aime pas les lumières trop fortes → 🟡 preference {add: "pas de lumière forte"}
- je préfère le jazz le matin → 🟡 preference {add: "jazz le matin"}
- mets ma musique le matin → 🟡 playMusic {user: current, when: matin}
- je préfère le silence le soir → 🟡 preference {add: "silence le soir"}
- retiens que je n'aime pas être dérangé le matin → 🟡 preference {add: "pas de bruit le matin"}
- je me lève à 7h → 🟡 preference {add: "lever 7h"}
- je me couche à 23h → 🟡 preference {add: "coucher 23h"}
- je rentre vers 18h → 🟡 preference {add: "rentre 18h"}
- retiens mes habitudes → 🟡 preference {learn: true}
- apprends mes habitudes → 🟡 preference {learn: true}
- observe quand je rentre → 🟡 preference {learn: arrivée}
- apprends quand j'allume les lumières → 🟡 preference {learn: lumières}
- propose-moi ce que j'aime → 🟡 preference {suggest: true}
- mets mes préférences → 🟡 applyPreferences
- applique mes habitudes → 🟡 applyPreferences
- remets la maison comme d'habitude → 🟡 applyPreferences
- remets mes réglages du soir → 🟡 applyPreferences {when: soir}
- remets mes réglages du matin → 🟡 applyPreferences {when: matin}
- fais comme d'habitude → 🟡 applyPreferences
- comme la dernière fois → 🟡 applyPreferences {last: true}
- remets tout comme hier → 🟡 applyPreferences {last: true}
- mets le salon comme je l'aime → 🟡 applyPreferences {room: salon}
- c'est trop fort, je n'aime pas → 🟡 preference {add: "son modéré"}
- retiens que je préfère moins fort → 🟡 preference {add: "son modéré"}
- je préfère 19 degrés dans la chambre → 🟡 preference {room: chambre, temp: 19}
- montre-moi mes préférences → 🟡 preferences {show: true}
- quelles sont mes préférences ? → 🟡 preferences {show: true}
- efface mes préférences → 🟡 preferences {clear: true}
- change ma préférence de température → 🟡 preference {edit: temperature}
- je préfère le thé au café → 🟡 preference {add: thé}
- je n'aime pas la musique forte → 🟡 preference {add: "pas de musique forte"}
- je préfère que tu chuchotes la nuit → 🟡 preference {add: "voix douce la nuit"}
- le matin, parle doucement → 🟡 preference {add: "voix douce le matin"}
- retiens que je n'aime pas les appels → 🟡 preference {add: "pas d'appels"}
- préfère les notifications silencieuses → 🟡 preference {add: "notifs silencieuses"}

<!-- FIN -->

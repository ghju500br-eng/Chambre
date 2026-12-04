# Route 45 — GPS pour voiture sans permis

Appli web (PWA) à installer sur l'écran d'accueil de l'iPhone. Elle calcule les itinéraires
**sans autoroute** et avec la **vitesse plafonnée à 45 km/h** (réglable), donc des temps de trajet
réalistes pour une voiture sans permis, là où Google Maps / Waze / Plans comptent 80-130 km/h.

## Installer sur l'iPhone

1. Ouvre le lien de l'appli dans **Safari** (pas Chrome).
2. Bouton **Partager** → **Sur l'écran d'accueil** → Ajouter.
3. Lance « Route 45 » depuis l'icône et **autorise la localisation**.

## Ce qu'elle fait

- Recherche d'adresse ou de lieu (« Leclerc Rodez », « 12 rue Victor Hugo Albi »…), ou **appui long sur la carte**.
- Itinéraire en profil *cyclomoteur* : pas d'autoroute, vitesse max réglable, jusqu'à 3 itinéraires au choix.
- Compare avec ce qu'annoncerait une appli GPS classique.
- **Guidage** : flèche de la prochaine manœuvre, distance, voix en français, recalcul si tu sors du trajet,
  heure d'arrivée en direct, compteur de vitesse.
- Réglages : vitesse max, **correction des temps** (l'appli te propose une valeur après chaque trajet en
  comparant le temps réel au temps prévu), éviter/préférer les grands axes, Maison/Travail, voix.

## Limites (à connaître)

- **Il faut garder l'appli ouverte et l'écran allumé** pendant le guidage : iOS coupe le GPS des applis web
  en arrière-plan. L'appli empêche la mise en veille quand c'est possible ; laisse le téléphone branché.
- Il faut du réseau (4G) pour la carte et le calcul. L'appli elle-même se charge hors ligne.
- Le profil cyclomoteur exclut les autoroutes ; les voies express (panneau « route pour automobiles »)
  sont normalement exclues aussi, mais ça dépend de la qualité des données OpenStreetMap : suis toujours les panneaux.
- Services gratuits utilisés : Valhalla (serveur FOSSGIS), Photon (komoot), Géoplateforme (IGN), tuiles OpenFreeMap.
  Ils sont gratuits mais sans garantie de disponibilité.

## Technique

HTML/CSS/JS sans build, MapLibre GL JS 5.24.1 embarqué dans `lib/`. Pour tester en local :
`python3 -m http.server -d carte-vsp` puis http://localhost:8000.

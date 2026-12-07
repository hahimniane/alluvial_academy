/**
 * The Classes screen's words, exactly as the Flutter app shows them
 * (lib/l10n/app_en.arb / app_fr.arb for the keys ZoomScreen, its filter
 * dialog, the roster block and the participants dialog use). Kept here rather
 * than in the shared dictionary because most are short labels ("Any",
 * "Select", "Join", "View") whose French depends on this screen.
 *
 * Strings Flutter hard-codes in English (section titles, "Today" on a card,
 * "No students", "No teacher assigned", the recordings tooltip, the bot
 * tooltip) stay English in both languages, as they do there.
 */

export type ClassesText = ReturnType<typeof classesText>;

export function classesText(fr: boolean) {
  const plural = (count: number, one: string, other: string) => (count === 1 ? one : other.replace("{count}", String(count)));
  return {
    // Screen
    title: fr ? "Cours" : "Classes",
    recordingsTooltip: "Class Recordings",
    searchHint: fr ? "Classes de recherche Enseignant Sujet étudiant" : "Search Classes Teacher Student Subject",
    clearSearch: fr ? "Effacer la recherche" : "Clear Search",
    filters: fr ? "Filtres" : "Filters",
    filtersCount: (count: number) => (fr ? `Filtres (${count})` : `Filters (${count})`),
    clear: fr ? "Effacer" : "Clear",
    zeroResults: fr ? "0 Résultats" : "0 Results",
    resultsCount: (count: number) => (fr ? plural(count, "1 résultat", "{count} résultats") : plural(count, "1 result", "{count} results")),
    headerTitle: fr ? "Vos cours" : "Your classes",
    headerBody: fr
      ? "Rejoignez vos cours directement dans l'application. Le bouton Rejoindre devient actif 10 minutes avant le début du cours."
      : "Join your classes directly in the app. The Join button becomes active 10 minutes before the class starts.",
    noActiveNow: fr ? "Aucun cours actif en ce moment" : "No active classes right now",
    switchTimeFilter: fr ? "Changez le filtre Heure sur À venir ou Tous pour parcourir d'autres cours." : "Switch the Time filter to Upcoming or All to browse other classes.",
    noMatchFilters: fr ? "Aucun cours ne correspond à vos filtres" : "No classes match your filters",
    noClassesFound: fr ? "Aucun cours trouvé" : "No classes found",
    tryAdjusting: fr ? "Essayez d'ajuster vos filtres ou de les effacer." : "Try adjusting your filters or clearing them.",
    tryClearing: fr ? "Essayez d'effacer les filtres ou revenez plus tard." : "Try clearing filters or coming back later.",
    clearFilters: fr ? "Effacer les filtres" : "Clear Filters",
    loadError: fr ? "Impossible de charger les classes NMessage" : "Unable To Load Classes NMessage",

    // Filter dialog
    time: fr ? "Heure du cours" : "Time",
    timeFilter: {
      all: fr ? "Tous" : "All",
      joinable: fr ? "Disponibles" : "Joinable",
      activeNow: fr ? "Actifs" : "Active",
      upcoming: fr ? "À venir" : "Upcoming",
      past: fr ? "Passés" : "Past",
    },
    dateRange: fr ? "Gamme de dates" : "Date Range",
    any: fr ? "Tous" : "Any",
    select: fr ? "Sélectionner" : "Select",
    teacher: fr ? "Professeur" : "Teacher",
    clearTeacherFilter: fr ? "Effacer le filtre de l'enseignant" : "Clear Teacher Filter",
    subject: fr ? "Matière" : "Subject",
    filterBySubject: fr ? "Filtrer par sujet" : "Filter By Subject",
    close: fr ? "Fermer" : "Close",
    cancel: fr ? "Annuler" : "Cancel",
    apply: fr ? "Appliquer" : "Apply",

    // Card
    controllerBot: (lane: number) => `Bot ${lane}`,
    join: fr ? "Rejoindre" : "Join",
    meetingNotReady: fr ? "Réunion pas prête" : "Meeting not ready",
    joinIn: (time: string) => (fr ? `Rejoindre (${time})` : `Join (${time})`),
    ended: fr ? "Terminé" : "Ended",
    notReadyContact: fr ? "La réunion n'est pas encore prête Contact" : "Meeting Is Not Ready Yet Contact",
    noVideoCall: fr ? "Cette classe n'a pas de" : "This Class Does Not Have A",
    copyLink: fr ? "Copier le lien de classe" : "Copy Class Link",
    linkCopied: fr ? "Lien de classe invité copié" : "Guest Class Link Copied",

    // Presence
    checkingRoom: "Checking who’s in the room…",
    refresh: fr ? "Actualiser" : "Refresh",
    unableParticipants: "Unable to load participants",
    availableWhenJoinable: fr ? "Disponible lorsque le cours peut être rejoint" : "Available when the class is joinable",
    noOneJoinedYet: fr ? "Personne n'a encore rejoint" : "No one has joined yet",
    inClassNow: (count: number) => (fr ? `En classe maintenant : ${count}` : `In class now: ${count}`),
    view: fr ? "Voir" : "View",
    participantsCount: (count: number) => `Participants (${count})`,
    noOneInRoom: fr ? "Personne n'est dans la chambre" : "No One Is In The Room",
    roles: {
      teacher: fr ? "Professeur" : "Teacher",
      student: fr ? "Étudiant" : "Student",
      admin: fr ? "Administrateur" : "Administrator",
    },

    // Roster
    contactsUnavailable: fr ? "Coordonnées indisponibles" : "Contact details unavailable",
    unknownStudent: fr ? "Élève inconnu" : "Unknown Student",
    notAvailable: fr ? "Sans objet" : "N/A",
    studentId: (id: string) => (fr ? `ID élève : ${id}` : `Student ID: ${id}`),
    noParentLinked: fr ? "Aucun parent associé" : "No parent linked",
    parentName: (name: string) => (fr ? `Parent : ${name}` : `Parent: ${name}`),
    noPhone: fr ? "Aucun numéro de téléphone" : "No phone number",
    phone: (phone: string) => (fr ? `Téléphone : ${phone}` : `Phone: ${phone}`),
  };
}

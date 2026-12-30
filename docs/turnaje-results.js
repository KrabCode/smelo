// Manual tournament results. Newest tournament has the highest id.
// Entries without points are listed in placement order (array order).
// TODO: move this data to Firebase once the turnaj system tracks final results itself.
const turnajeResults = [
  { id: 1, results: [
    { name: 'Dima', points: 4300 },
    { name: 'Levko', points: 2800 },
    { name: 'Krab', points: 1700 },
  ] },
  { id: 2, results: [
    { name: 'Dima', points: 2000 },
    { name: 'Váňa', points: 1700 },
    { name: 'Misha', points: 1700 },
    { name: 'Miriss', points: 400 },
  ] },
  { id: 3, results: [
    { name: 'Krab', points: 2600 },
    { name: 'Miriss', points: 2600 },
    { name: 'Váňa', points: 1300 },
  ] },
  { id: 4, results: [
    { name: 'Bambus', points: 3200 },
    { name: 'Renda', points: 1900 },
    { name: 'Krab', points: 1300 },
  ] },
  { id: 5, results: [
    { name: 'Dima', points: 3700 },
    { name: 'Krab', points: 2000 },
  ] },
  // Sit and go: only the top n placements pay out money; everyone still earns
  // ranking points based on the full player count (n players, n..1 points).
  { id: 6, type: 'sitAndGo', results: [
    { name: 'Krab', points: 7, money: 900 },
    { name: 'Váňa', points: 6, money: 400 },
    { name: 'Renda', points: 5 },
    { name: 'Denis', points: 4 },
    { name: 'Miriss', points: 3 },
    { name: 'Humr', points: 2 },
    { name: 'Dima', points: 1 },
  ] },
  { id: 7, results: [
    { name: 'Dima' },
    { name: 'Renda' },
    { name: 'Michal' },
  ] },
  { id: 8, results: [
    { name: 'Bambus', money: 2200 },
    { name: 'Dima', money: 1400 },
    { name: 'Váňa', money: 900 },
  ] },
  { id: 9, type: 'christmas', results: [
    { name: 'Krab', money: 4100 },
    { name: 'Levko', money: 2400 },
    { name: 'Dima', money: 1600 },
  ] },
];

function renderTurnajeResults() {
  const container = document.getElementById('turnajeList');
  if (!container) return;

  const sorted = [...turnajeResults].sort((a, b) => b.id - a.id);

  const medals = { 1: '🥇', 2: '🥈' };

  container.innerHTML = sorted.map(function(turnaj, turnajIndex) {
    const results = [...turnaj.results].sort((a, b) => (b.points || 0) - (a.points || 0));
    let rank = 0;
    const rows = results.map(function(entry, i) {
      if (i === 0 || entry.points == null || entry.points !== results[i - 1].points) rank++;
      entry.rank = rank;
      const rankLabel = medals[rank] || (rank + '.');
      const valueHtml = entry.money != null ?
        '<span class="turnaj-value">' +
          '<span class="turnaj-money">' + entry.money + ' Kč</span>' +
          (entry.points != null ? '<span class="turnaj-points secondary">' + entry.points + '</span>' : '') +
        '</span>' :
        (entry.points != null ? '<span class="turnaj-points">' + entry.points + '</span>' : '');
      return '<div class="turnaj-row rank-' + rank + '">' +
        '<span class="turnaj-rank">' + rankLabel + '</span>' +
        '<span class="turnaj-name">' + entry.name + '</span>' +
        valueHtml +
      '</div>';
    }).join('');
    const cardClass = 'turnaj-card' + (turnajIndex === 0 ? ' latest' : '') +
      (turnaj.type === 'christmas' ? ' christmas' : '');
    const title = turnaj.type === 'sitAndGo' ? 'Sit & Go' :
      turnaj.type === 'christmas' ? '🎄 Vánoční turnaj' : (turnaj.id + '. turnaj');
    return '<div class="' + cardClass + '">' +
      '<div class="turnaj-title">' + title + '</div>' +
      rows +
    '</div>';
  }).join('');
}

renderTurnajeResults();

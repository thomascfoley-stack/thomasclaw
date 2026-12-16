// Words that link nothing, though many texts share them: grammar, the verbs
// memories are written with, days and months. Without accents or apostrophes.
export const SMALL_WORDS = wordSet(`
a about above across actually add after again against ago all almost also although always am among an and another any
anyone anything are around as ask asked asks at away back be became because become been before being below best
better between big both but buy by call called calls came can cannot cant come comes coming could couldnt day days did didnt
different do does doesnt doing done dont down during each eat either else end enough etc even ever every everyone everything
far few find first following for found from full gave get gets getting give given gives go goes going good got had has
hasnt have having he her here hers him his how however i id if ill im in instead into is isnt it item items its ive
just keep keeps kept kind knew know known knows last late later least less let lets like liked likes list little
long look looking looks lot made main make makes making many may maybe me mean means might mine more most much must
my near need needed needs never new next no none nor not note notes nothing now of off often ok okay old on once one
ones only or order other others our ours out over own part pay per perhaps place please plus prefer preferred prefers
put quite rather really remember remembered run said same saved saw say says see seen send sent set several shall she
should show since small so some someone something soon still such sure take takes taken talk tell than thanks that
thats the their them then there these they theyre thing things think this those though three through time times to
today together told tomorrow too took toward try trying two under until up upon us use used user users uses using
usually very via want wanted wants was wasnt way ways we week weeks well went were what whats when where whether which
while who whole whom whose why will with within without wont work working works would wouldnt write wrote year years
yes yesterday yet you your yours
monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun
january february march april june july august september october november december
jan feb mar apr jun jul aug sep sept oct nov dec
morning afternoon evening night month months hour hours minute minutes date utc
true false null chat agent agents memory memories file files untitled document
sie ihr ihre ihrem ihren ihrer ihnen
`);

// The grammar of other languages. Some of it is also somebody's name (Mia,
// Ella), so a capital in the middle of a sentence says it isn't grammar.
export const SMALL_WORDS_ELSEWHERE = wordSet(`
al algo alguien ante antes aqui asi aunque cada como con contra cual cuando cuanto de del desde donde dos durante el
ella ellas ellos en entre era eres es esa ese eso esta estaba estan estar este esto estos fue fueron gusta ha hace
hacer hacia han hasta hay la las le les lo los mas me mi mientras mis mismo mucho muy nada ni nos nosotros nuestra
nuestro o otra otro para pero poco por porque prefiere puede que quien quiere se sea segun ser si siempre sin sobre
son su sus tambien tan tanto te tener tengo tiene tienen toda todas todo todos tu tus un una uno usted usuario y ya yo
ai alors apres au aussi autre autres aux avant avec avez avoir c car ce cela celle celui ces cest cet cette ceux chez
comme dans depuis des deux doit donc du elle elles encore entre est et etait ete etre eu fait faire il ils je jusqu
leur leurs lui ma mais meme mes moins mon ne non nos notre nous on ou par parce pas pendant peut plus pour pourquoi
prefere quand quel quelle quelque qui quil quoi sa sans sera ses si son sont sous sur ta tes ton toujours tous tout
toute toutes tres trop un une utilisateur vers veut voici voila vos votre vous vont
aber alle allem allen aller alles als also am an andere anderen auch auf aus bei beim bin bis bist damit dann das dass
dein deine dem den denn der des dessen deshalb die dies diese diesem diesen dieser dieses doch dort du durch ein eine
einem einen einer eines er es etwas euch euer fur ganz gegen gibt haben hat hatte hatten hier hinter ich ihm ihn ihnen
ihr ihre ihrem ihren ihrer im immer in ist ja jede jedem jeden jeder jedes jetzt kann kein keine keinen konnen konnte
mag man mehr mein meine meinem meinen mich mir mit mochte muss mussen nach nicht nichts noch nun nur nutzer ob oder
ohne sehr sein seine seinem seinen sich sie sind so soll sollte sondern uber um und uns unser unsere unter viel vom von
vor wann war waren warum was weil weiter welche welcher wenn wer werden wie wieder will wir wird wo wurde wurden zu zum
zur zwei zwischen
agora ainda ao aos aquela aquele aqui as ate cada com como da das dela dele deles depois do dos e ela elas ele eles em
entao entre era essa esse esta estao estava este eu foi foram gosta ha isso isto ja lhe mais mas mesmo meu meus minha
muito na nao nas nem no nos nossa nosso num numa o onde os ou para pela pelas pelo pelos por porque prefere pode quando
quem quer sao se sem ser seu seus so sua suas tambem tem tenho ter teu tudo uma umas usuario utilizador voce voces
ad agli ai al alla alle allo anche ancora avere aveva che chi ci come con contro cosa cosi cui da dagli dai dal dalla
dalle degli dei del della delle dello dentro di dopo dove due ecco ed era erano essere fa fare fino fra gia gli ha
hanno ho il io la lei li loro ma mentre mi mia mie miei mio molto ne negli nei nel nella nelle noi non nostra nostro
ogni oppure per perche piu poi preferisce prima puo quale quando quanto quella quelle quelli quello questa queste
questi questo qui quindi sempre senza sia siamo si solo sono sta stato sua sue sugli sul sulla suo suoi te ti tra tu
tua tuo tutta tutte tutti tutto un una uno utente va vi voi vuole
aan al alle alles als altijd andere ben bij dan dat de deze die dit doen door een en er ge geen geweest haar had heb
hebben heeft hem het hier hij hoe hun iemand iets ik in is ja je jij jouw kan kunnen maar meer men met mij mijn moet na
naar niet niets nog nu of om omdat ons onze ook op over reeds te tegen toch toen tot u uit uw van veel voor waar wanneer
want waren was wat we wel werd wie wij wil worden wordt zal ze zei zelf zich zij zijn zo zonder zou
`);

function wordSet(words: string): ReadonlySet<string> {
  return new Set(words.trim().split(/\s+/));
}

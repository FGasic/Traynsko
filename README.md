# Traynsko

Entrenador de repertorio de ajedrez. Repites una línea de tu repertorio con el reloj en marcha y, al terminarla, juegas la posición contra un bot que corre en tu propio dispositivo: Trayner, que juega como una persona del nivel elegido, u otros bots basados en Stockfish. Cada partida queda en tu registro, con visor jugada a jugada.

## Entrar y entrenar

- **Solo con cuentas aprobadas.** Quien entra con Lichess por primera vez envía una solicitud (con un mensaje opcional) y espera a que el maestro la apruebe en la Sala. Hasta entonces solo ve el estado de su solicitud. Las cuentas que ya existían antes de las aprobaciones quedan aprobadas.
- **Solo con Lichess**: sin cuenta no se entra a ningún repertorio (no hay invitados ni catálogo público).
- **Mis repertorios**: cada cuenta aprobada crea sus propios repertorios (7 por cuenta, ampliable por el maestro a cuentas concretas; hasta 70 líneas cada uno) y entra a ellos sin clave. Ver «Repertorios propios».
- **Compartidos conmigo**: los repertorios que otra cuenta (o el maestro) le compartió, con «Nuevo» hasta abrirlos. Ver «Compartir».
- **Portada** (pulsando el título): esas dos listas. Mientras dura la transición, *Usar una clave* abre con una clave antigua su repertorio, que queda en «Compartidos conmigo».
- **Biblioteca**: las líneas del repertorio abierto (sin catálogo de los demás).
  - Cada jugador elige qué líneas entrena (por línea, por conjunto o por capítulo) y las agrupa en **conjuntos** propios: se crean, renombran, ordenan, pliegan (queda solo el título) y se llenan arrastrando cada línea por su asa (ratón o dedo, con desplazamiento automático) o desde su menú ⋯.
  - **Buscar** por nombre o por jugada, con letras españolas o inglesas y número opcional (`12.Ae3`, `12.Be3`, `2...Cf6`, `Cd7` encuentra `Nbd7`). Sobre el resultado: *Entrenar solo estas*, activar, desactivar o agrupar.
  - El entrenamiento usa solo las líneas activas; el tablero indica cuántas hay cuando no son todas. Las líneas nuevas que suba el maestro entran activas.
  - **Al azar** o **En orden** (aquí y en el engranaje, es el mismo ajuste): en orden, las líneas activas salen una tras otra tal como las muestra la Biblioteca (capítulo a capítulo; dentro de cada uno, los conjuntos en su orden y luego las líneas sin conjunto). Una línea cuenta como hecha al empezarla o al saltarla con *Otra línea*, así que el orden sigue tras cerrar la app; al terminar la última vuelve a la primera. La línea siguiente aparece marcada en la lista, y *Volver a la primera* reinicia el orden. Se guarda en el dispositivo, por repertorio.
  - La selección se identifica por las jugadas de cada línea (no por el capítulo ni el nombre): sobrevive a renombrar o volver a subir un capítulo. Se guarda en el servidor por persona y repertorio (cuenta de Lichess o nombre) y en el dispositivo, así que es la misma en el móvil y en el ordenador.
- Al abrir un repertorio la partida no empieza sola: el tablero espera a **Comenzar partida**. El engranaje, en la esquina del tablero, permite ajustar antes la fuerza del bot, el color (el del repertorio o el contrario), el orden de las líneas (al azar o en orden) y el ritmo.
- Con el color contrario repites las respuestas de la línea mientras tu repertorio juega solo; no se ganan emblemas.
- Salir de una partida en curso (otro repertorio, la Sala) pide confirmación.

## Modo Netero

Entrenamiento solo de la apertura, en su propia pestaña. Principio: **el reintento es entrenamiento; la primera pasada es examen.**

- **Mecánica**: el rival responde al instante. Una jugada incorrecta suma un *fail* y se retira; tras tres intentos se puede ver la jugada. Si la línea tuvo algún fail, se repite desde 2 jugadas propias antes del primer fallo (nunca antes de donde empezó a preguntar) hasta hacerla limpia; solo entonces llega la siguiente.
- **Autopiloto** (v1.1): lo ya acertado en la sesión avanza solo, deprisa (200 ms por jugada), y la línea pregunta desde la primera jugada propia nueva, fallada o vencida. Cada jugada acertada a la primera se reproduce sola en sus k − 1 apariciones siguientes y vuelve a preguntarse en la k-ésima (k al azar entre 5 y 9, uno por pasada, para que el tronco vuelva en bloque). Una jugada fallada se pregunta en su siguiente aparición. Si el autopiloto cubriría menos de 5 jugadas propias, la línea se pregunta entera: los troncos cortos no cambian. Los parámetros están en `NETERO` (`shared/netero.ts`).
- **Modalidades**: *Netero completo* (todas las líneas activas del repertorio o de un capítulo, en orden aleatorio) y *Repetir solo errores* (desde el resultado). Las 3 líneas de la Campaña usan la misma mecánica.
- **Nota** = 100 × Precisión × Ritmo. Precisión: jugadas acertadas al primer intento / jugadas. Ritmo: min(1, t₁₀₀ / tiempo medio), con t₁₀₀ = 2,0 s (`NETERO.t100Ms` en `shared/netero.ts`, provisional). Cada jugada (posición + jugada esperada) cuenta una sola vez, la primera vez que aparece (que siempre se pregunta), así que el tronco común no infla la nota. El tiempo corre desde que la posición queda lista hasta la jugada correcta, sin animaciones, sin autopiloto, sin el destello del error y sin pausas. Las repeticiones y las jugadas que vuelven a preguntarse no puntúan. El parcial de cada línea solo se compara con tu mejor marca (y solo la actualiza) si la línea se preguntó desde la jugada 1.
- **Récords** (con cuenta de Lichess): personales, uno por repertorio completo y por capítulo, en el Atlas y en la pantalla de Netero. Solo cuentan si todas las líneas del alcance están activas (si no, la sesión es práctica). El récord va ligado a una huella del contenido, que el servidor comprueba: si el capítulo cambia, el anterior queda como «versión anterior».
- **Top 3**: en un repertorio compartido (desde dos cuentas con nota en el alcance), las tres mejores notas, una por persona, con su nombre de Lichess y el dispositivo. En Ajustes, «Aparecer en los rankings de Netero» permite quedar fuera sin perder los récords.
- **Pausa**: manual o automática al cambiar de pestaña, de aplicación o de ventana; el tablero se oculta y el cronómetro se detiene. La sesión se guarda en el dispositivo tras cada jugada y se puede continuar después de cerrar la app.
- Una primera pasada limpia otorga el emblema de la línea si aún no lo tenía; las jugadas del autopiloto cuentan como acertadas.
- **Progreso** (fases 1, 2 y 3): fase 1, sin interfaz: con cuenta de Lichess, el servidor guarda aparte (`tr:ntl:<repertorio>:<cuenta>`) los **últimos 10 intentos de cada línea** (solo el primero de cada sesión: fecha, si salió limpia desde la jugada 1 y, si falló, la jugada donde se equivocó la primera vez) y el **historial de sesiones** de Netero (día, modalidad, alcance y huella si podía dar récord, dispositivo, nota, precisión y ritmo; hasta 400). Una partida de Entrenar que juega la línea limpia desde la primera jugada cuenta como un intento limpio; el emblema que da Netero no suma otro. De los intentos sale la fecha del último acierto limpio (`lastClean`). `GET /api/progress` lo devuelve. Los parámetros están en `NETERO` (`attemptsMax`, `attemptLinesMax`, `sessionsMax`). Se borra con la cuenta o con el repertorio.
  - **Fase 2, en el Atlas:** cada carta ganada tiene un reloj (lo más reciente entre su último intento limpio y la fecha de su emblema, así que lo ganado antes de Progreso también cuenta): hasta 30 días está **dominada**, de 31 a 90 **fría** y a partir de 91 **por repasar**; esta última conserva color, marco y elecciones pero pierde el holograma, y vuelve con cualquier pasada limpia (Netero o partida). Nunca vuelve a gris ni a oculta. El **Dominio** es la parte del repertorio que sigue dominada, ponderada por el peso de cada línea en tus partidas reales (sin pesos, cada línea vale lo mismo); las barras de capítulo muestran dominadas, frías y por repasar. Hay contador y filtro «Por repasar» (solo si hay alguna) y la ficha dice cuánto hace del último acierto. Umbrales en `PROGRESS` (`shared/progress.ts`); si `/api/progress` no se puede leer, las cartas usan solo la fecha del emblema.
  - **Fase 3, en el Atlas:** el panel **Progreso** tiene la **Tendencia de Netero** (la nota de cada sesión del repertorio completo o de un capítulo, con selector de alcance y de dispositivo; P y R se pueden añadir; un anillo marca los récords de cada versión y una línea de puntos, el cambio de contenido; hacen falta 3 sesiones) y el **Hábito** (calendario de 12 semanas: días de Campaña hecha, días cubiertos por una tregua y días solo con Netero; racha actual y mejor). La curva del **Nivel de Campaña** (con el nivel inicial y el máximo) va en el panel de Campaña, encima de la tira de las últimas 10 partidas. Solo cuentan las sesiones que podían dar récord (alcance completo, líneas activas). La racha de la cuenta guarda ahora `days` (días que sumaron, hasta 200) y `covered` (días salvados por tregua, hasta 60); antes de este cambio no se guardaban, así que los días de Campaña anteriores salen del historial de cada repertorio y los de tregua empiezan a verse desde ahora. Lógica en `shared/progress.ts` (`trendPoints`, `levelTrend`, `habitDays`, `calendarDays`); gráficos en `src/ui/Progreso.tsx`.
  - **Comparar intentos:** cada sesión guarda su **tiempo medio por jugada** (`meanMs`), porque el ritmo R llega al 100 % por debajo de 2 s/jug y deja de mostrar la mejora. Al guardar una sesión con récord posible, el servidor devuelve `trend`: las últimas 10 del mismo alcance, contenido y dispositivo (`comparable`). La hoja de resultado compara **Hoy / Anterior / Récord** en nota, s/jug y tiempo (con la diferencia en verde o rojo), dibuja esas sesiones en pequeño con el récord como línea, y dice cuánto faltó para el récord («Te faltaron 6 para tu récord (80)»). Antes de empezar un Netero completo, el **objetivo**: «superar 80, tu récord (1,4 s/jug)». La Tendencia tiene la métrica **Tiempo · s/jug** con su mejor marca por versión.
  - **Repasar:** la ficha de una carta tiene «Repasar en Netero» (esa línea sola) y el filtro «Por repasar» tiene «Repasar las N en Netero». Es práctica (modo `review`): no da récord, pero una pasada limpia a la primera revalida la línea. Si había una sesión de Netero a medias, se pregunta antes de dejarla; durante la partida de la Campaña, no se interrumpe.
  - **Frías en la Campaña:** la fase de memoria toma primero la cola de errores y después las líneas frías o por repasar (las que más tiempo llevan sin acierto limpio), dejando siempre al menos un hueco al azar para que salgan las no ganadas (`planCampaign`, `dueKeys`).
- **Visor de líneas** (Biblioteca, `src/ui/LineViewer.tsx`, `shared/tree.ts`):
  - **Abrir**: tocar una línea abre el tablero en esa línea (con una búsqueda, en la primera jugada encontrada).
  - **Recorrer**: ← y → recorren las jugadas sin borrar nada; ↑ y ↓ (o Anterior y Siguiente) pasan de línea.
  - **En esta posición**: tu jugada (o la **contradicción**, si hay dos) y las respuestas del rival que cubres, cada una con su número de líneas; tocarla abre esa línea.
  - **Editar** desde el visor: seguir distinto desde la jugada del cursor, alargar, recortar aquí, renombrar, mover y borrar.
  - **Constructor**: tocar una jugada mueve el cursor y ya no borra lo que sigue; jugar otra jugada sustituye la continuación, y Deshacer deshace el último cambio.
- **Forja** (dificultad de cada línea, `shared/forja.ts`): se deriva del registro de intentos de Progreso, sin datos nuevos. Cada fallo suma una brasa (hasta 3) y pone a cero los días limpios; un acierto limpio en un día nuevo suma un día; con 3 días limpios la línea queda **forjada**. Se ve:
  - en la Biblioteca, con las brasas junto al nombre (o una marca dorada si está forjada);
  - en la ficha del Atlas, con el calor, dónde se quema y los últimos intentos ✓/✗;
  - en el resumen de Netero, con las líneas que se calentaron, se enfriaron un día o quedaron forjadas;
  - en Netero, en la tarjeta **Forja**: las líneas al rojo (las 3 más calientes y cuántas más) y «Templar», una sesión de práctica (modo `forja`, `planForja`) con las que aún no salieron limpias hoy, hasta 10, la más caliente primero. Solo cuenta un día limpio por día: si hoy ya salieron todas, la tarjeta lo dice y ofrece «Repasar igualmente».

  La memoria de la Campaña toma primero las líneas al rojo (`hotKeys`, la más caliente primero), luego la cola de errores y después las frías.

## La Campaña

El flujo diario, en la pestaña Netero (con cuenta de Lichess). Es personal: no tiene puntos ni ranking; se mide con la **racha** y el **nivel del rival**.

- **Una al día por repertorio**: primero un Netero de 3 líneas (primero las de la cola de errores), luego una **partida completa 10+5** contra Trayner desde donde termina una de esas líneas, elegida al azar. El rival lleva el nombre de un GM.
- **Nivel del rival**: empieza en 2000 (o el que se elija la primera vez, de 1800 a 2400) y sube 50 con victoria, se mantiene con tablas y baja 50 con derrota, entre 1800 y 2800. Es por repertorio.
- **Racha** (por cuenta): suma un día por Campaña completada. Abandonar antes de la jugada 20 cuenta como derrota y ese día no suma. Cada 7 días seguidos se gana una **tregua** (máximo 2), que cubre sola un día sin Campaña. A los 7 días se desbloquea el tablero «Campaña» en Ajustes.
- **Colección de rivales**: cada GM al que ganas o haces tablas queda en el Atlas.
- La Campaña empezada antes de medianoche cuenta para su día. Todo se guarda en el dispositivo tras cada paso (la partida también) y se puede continuar después de cerrar la app.
- En Entrenar, mientras la Campaña de hoy esté pendiente, aparece un aviso que lleva a ella. Las partidas de Campaña quedan en el registro marcadas «Campaña».

## Analizar con Trayner

El análisis de una partida, al terminarla (Entrenar y Campaña) o desde *Mis partidas*, como se hace con el módulo: lo que pensaste con su evaluación, la partida con sus signos y tu primer error. El análisis está en `src/lib/review.ts`, lo que el motor recuerda en `src/lib/facts.ts` y la pantalla en `src/ui/Review.tsx`.

- **Al terminar**: *Con Trayner* o *En Lichess* (su tablero de análisis, desde tu lado y en la jugada donde acaba la línea). Analizar la partida la guarda sola, una vez: ocupa unos 2 KB. Si no se analiza, se sigue preguntando.
- **Tus ideas**: pregunta qué más consideraste en tres momentos como mucho (tu jugada más pensada, tu primer error y el mayor). Cada jugada que haces en el tablero recibe su evaluación en el acto, y su signo cuando llega a la profundidad final. Se pasa de un momento a otro con las flechas o con su ficha, y la pestaña se abre siempre: con todo ya visto, para volver a ellos; sin nada que preguntar, lo dice.
- **La partida**: todas las jugadas tras la línea con su evaluación y su signo; debajo de cada fallo tuyo, la mejor y las que consideraste. El tablero es libre en cualquier posición, con las tres mejores líneas del módulo en vivo. Una posición tiene una sola evaluación: la misma en la notación, en la barra y en el panel; y como la mejor vale lo que la fila anterior (`level` en `review.ts`), lo que cede un fallo es la diferencia entre dos números a la vista.

  | Signo | Cuándo |
  |---|---|
  | `!!` | la mejor, entrega dos puntos de material o más, y cualquier otra es un error |
  | `!` | cualquier otra es un error (`?` o `??`) y como mucho la mitad la jugaría |
  | `!?` | buena, la jugaría el 15 % o menos, y la respuesta natural del rival falla |
  | `✓` | buena: a 0,20 o menos de la mejor |
  | `?!` | dudosa: cede de 0,20 a 0,60 |
  | `?` | mala: cede más de 0,60 |
  | `??` | cambia el resultado |
  | `✕` | el rival acababa de fallar por más de 0,60 y se le devuelve (si con la mejor seguías en la partida) |

  Con la partida ya decidida (más de 4 peones) no se pone ningún signo, y cuando un bando ya gana solo cuenta lo que devuelve algo. Cuántos la jugarían lo dice Maia al nivel del rival: sin ella no hay signos de mérito, y el resto sigue igual.
- **Hitos** (`src/ui/Hitos.tsx`): bajo la barra que va jugada a jugada, otra que pasa solo por las jugadas con signo, tuyas (arriba) y del rival (abajo), en el orden de la partida: adelante, atrás (también con ↑ y ↓) o directo a cualquiera. Está igual en las partidas analizadas de *Mis partidas*.
- **El resumen**: la posición de tu primer error (la primera jugada a más de 0,20 de la mejor), con la tuya, la mejor y las rutas claras: una pieza que tras la mejor va a la misma casilla contra al menos tres de cada cuatro de las respuestas naturales del rival (hasta cinco, las de Maia), cada una con su búsqueda y en cuatro de sus cinco últimas profundidades. Salen pocas: en una de cada cuatro partidas simuladas. También el comentario de tu PGN donde acaba la línea, cuántas veces juegan cada una los maestros y los jugadores de Lichess de 1800 o más y, si no hay partidas, cuántos la jugarían según Maia. Si no hay error, o no hay ruta clara, no se dice nada.
- **La verdad**: Stockfish 19 a profundidad 24 (`TRUTH`). Una diferencia dudosa (de 0,12 a 1,00) se confirma buscando las dos jugadas juntas. Medido con 72 jugadas de partidas simuladas frente al Stockfish completo (la red grande, 8 millones de nodos por jugada): mismo signo en 62, nunca a más de un escalón, y ningún fallo grave sin ver. Lo que queda está en torno a 0,20, donde el completo, con la mitad de nodos, tampoco coincide consigo mismo en 8.
- **Lo que ya se sabe no se vuelve a calcular** (`src/lib/facts.ts`): una posición llevada hasta el final es un dato, en esta partida y en cualquier otra que pase por ella, también al cerrar y volver a abrir la app (IndexedDB, 12.000 posiciones; las más antiguas dejan sitio). La primera búsqueda que llega al final pone su evaluación, y otra solo la cambia si encuentra una jugada mejor (también si la encuentras tú): entonces se corrigen los signos que dependían de ella.
- **En el dispositivo**: motores propios, distintos del de Trayner (compartirlo le dejaría el análisis en memoria): hasta cuatro en un ordenador y dos en un teléfono, repartidos en `src/lib/pool.ts` (lo que esperas va primero). Sigue la partida mientras piensas tú, para que al final esté casi hecha, y si no se abre se detiene a los dos minutos.
- **Sin gastar de más**: en un teléfono, o en un ordenador donde una partida tardaría más de cinco minutos, cada posición se mira a profundidad 18 (`LIGHT`) y solo lo dudoso llega a 24. Medido en 541 jugadas de ocho partidas simuladas: con el 44 % de los nodos, mismo signo en 494; en las otras 47, el Stockfish completo da la razón 23 veces al análisis entero y 19 al ligero. De 51 fallos graves, 4 se quedan sin signo. La leyenda lo dice, y un dispositivo más capaz termina el trabajo al abrir la partida (`l` en lo guardado). Con el teléfono bloqueado o en otra app, los motores se paran; y no se adelanta nada si no abriste los tres últimos análisis o si queda un 20 % de batería o menos sin cargar.
- **Se guarda con la partida** (`shared/review.ts`, `PUT /api/games/:id/review`, alrededor de 1 KB): en otro dispositivo se abre anotada, y el PGN exportado lleva los signos, las evaluaciones (`[%eval]`) y la mejor en cada fallo tuyo.
- **Reverso de la carta** (`shared/findings.ts`, `src/ui/CardBack.tsx`): el primer error queda detrás de la carta de su línea. En el Atlas, una esquina dorada doblada avisa de que hay algo detrás; la ficha se gira. Con cuenta, en el servidor (`GET`/`POST /api/findings`, `DELETE /api/findings/:id`, `tr:fnd:<repertorio>:<cuenta>`): 12 por carta y 400 por repertorio; si el mismo vuelve a salir en otra partida, cuenta cuántas veces. Se borra con la cuenta o con el repertorio. Va ligada a la huella de la línea, como el emblema.

## Repertorios propios

- **Nuevo repertorio**: nombre y color. Después, **Añadir líneas** (Biblioteca) desde un PGN subido, arrastrado o pegado: cada partida y **cada variante** es una línea, con nombre automático («Benko · Aceptada · 5.e3»).
- **Cristalizar PGN** (*Añadir líneas › PGN › Cristalizar*): convierte un PGN de trabajo (un estudio de Lichess o un archivo de ChessBase, con variantes de más, alternativas propias y líneas muy largas) en unas pocas líneas representativas: unas 25 por defecto, no todo lo que tiene el archivo. Un PGN con más de tres veces el límite en variantes va directo aquí (importarlo tal cual sigue siendo posible). El archivo no se cambia; las decisiones quedan en el dispositivo hasta guardar (`prefs.crystal`, por huella del archivo). Tres pasos:
  1. **Material**: qué partidas del archivo entran y con qué color juegas (se adivina: el bando que menos ramifica).
  2. **Tus jugadas**: en cada posición (transposiciones unidas) donde el archivo tiene varias jugadas tuyas, queda la principal del archivo, nunca una marcada con ? o ?!. Se puede cambiar.
  3. **Selección**: la app propone y tú apruebas. Se consulta a Maestros y Lichess por rondas, una jugada más profundo cada vez y como mucho 1.200 posiciones por consulta, con la misma caché y cuota que la Depuración. Sin consultar, la propuesta sigue las jugadas principales del archivo.
     - **Tronco**: la línea más probable y, después, la más probable por cada respuesta del rival que cuenta (las reglas de *Variantes no consideradas*), mientras sale en al menos el 1 % de las partidas.
     - **Líneas interesantes** (hasta el 40 % del objetivo), cada una con su motivo, contando solo lo que tiene desde donde se separa del tronco. Se toman por turnos, un tipo cada vez, para que estén todos los que tiene el archivo:
       - *Tierras Prometidas*: termina en una partida modelo, en una valoración del archivo a favor (⩲, ±, +-), en un comentario, o en una posición donde puntúas al menos 60 % en Lichess.
       - *Errores del rival que se juegan*: una respuesta marcada con ? o ?! con partidas en Lichess, o una con al menos 30 partidas tras la que puntúas 60 % o más y 8 puntos más que en el resto de la posición.
       - *Donde tu bando suele fallar*: en Lichess, al menos el 20 % juega otra cosa en tu lugar y puntúa 7 puntos menos que tu jugada.
       - *Tácticas*: una jugada tuya con ! o !!.
       - *Planes humanos del rival*: una respuesta que no cuenta en Maestros y sí se juega en Lichess (10 % o más).
       - *Muy teóricas*: los maestros la siguen jugando pasada la jugada 12.
     - Como mucho dos líneas interesantes salen del tronco en el mismo punto, y una por motivo (una partida modelo, un error).
     - Las líneas llegan hasta donde llega el análisis y terminan en tu jugada; la cola de una partida modelo se corta 10 jugadas después de separarse del resto del archivo.
     - Se marca o desmarca cada línea; *Más candidatas* muestra el resto por tipo. *Descartar* quita una variante del árbol desde donde se separa de las demás (se puede recuperar). El objetivo se cambia de 5 en 5.
     - Los capítulos (hasta los que quedan de 10) se reparten donde las líneas se ramifican, con el nombre del capítulo del archivo que más tiene; las ramas sueltas van a «Otras líneas».
     - Lo que ya está en el repertorio o lo contradice no se guarda, y la Depuración corre sola en la primera vez.

  Lector en `shared/pgnTree.ts` (comentarios `{}` y `;`, `$n` y símbolos, `[%cal]`/`[%csl]`/`[%evp]`/`[#]` que no son comentarios, partidas fusionadas en un árbol: un archivo de 21 capítulos y 15.000 jugadas se lee en unos 2 s sin congelar la página) y motor en `shared/crystal.ts` (grafo de posiciones: cada posición se desarrolla una vez por su camino más corto y los otros órdenes terminan al transponer).
- **Vista previa** antes de guardar: cada línea aparece como *Nueva*, *Alarga una línea* (sustituye a la guardada que es su comienzo), *Ya está*, *Sin jugadas tuyas* o *Contradicción*. Hay contradicción cuando en una misma posición (también por transposición) y con tu color al turno dos líneas juegan distinto: se explica con las jugadas y se resuelve con *Elegir esta* (las líneas que la contradicen se dejan fuera o se borran, avisando antes). Dos líneas que solo cambian el orden de las mismas jugadas (ver «Orden indistinto») no son contradicción: se guardan las dos.
- **En el tablero** (*Añadir líneas › Tablero*): se juegan las jugadas de ambos bandos; unas flechas y unos botones muestran lo que el repertorio ya juega en esa posición (verde: tus jugadas; azul: respuestas del rival), y tocar una jugada de la lista vuelve a ella para ramificar. La línea se comprueba como una importación (nueva, alarga otra y la sustituye, ya está, contradicción) y se le sugiere nombre a partir de la línea de la que sale.
- **Guía de jugadas** (junto al tablero de *Añadir líneas*, al estilo de Chessbook): en cada posición, las jugadas que se juegan, con el nombre de la apertura (lista abierta de Lichess), su porcentaje en partidas de **maestros** (o de jugadores de Lichess 1800+ en blitz, rápidas y clásicas cuando los maestros tienen pocas partidas), la **evaluación** de Stockfish en el dispositivo y la barra de **resultados**. Tocar una fila juega la jugada. Cuando le toca al rival, sus respuestas salen por frecuencia y las que aún no cubres se marcan «sin cubrir», con el porcentaje cubierto. Los datos vienen del explorador de Lichess a través del servidor (`POST /api/explorer`), con el token de la propia cuenta del jugador, y se guardan en caché para todos (`tr:ex:*`, 30 días los maestros y 7 Lichess). Sin token (cuentas que entraron antes de esto) se ofrece *Conectar con Lichess* una vez, y mientras tanto la guía muestra las mejores jugadas de Stockfish.
- **Guardar y siguiente**: guarda la línea y vuelve justo antes de la última jugada del rival, para preparar otra respuesta.
- **Menú ⋯ de cada línea** (dueño y colaboradores): alargar o *nueva línea desde aquí* (en el tablero), recortar (se toca la última jugada que se conserva), renombrar, mover a otro capítulo o borrar, con *Deshacer* unos segundos. Renombrar conserva emblema y récords; cambiar jugadas hace de ella una línea nueva.
- **Repertorio** (botón junto a *Añadir líneas*): capítulos (hasta 10: crear, renombrar, ordenar, cambiar de color, borrar con sus líneas) y **exportar PGN** (una partida por línea, se vuelve a importar tal cual); quien lo creó también lo renombra y lo borra. Los capítulos vacíos no aparecen al entrenar.
- Cada cambio guarda el repertorio entero de una vez (`PUT /api/mine/:id`), así que mover una línea o borrar un capítulo nunca queda a medias.
- El servidor repite todas las comprobaciones: jugadas legales, máximo de 70 líneas, contradicciones y líneas repetidas o contenidas en otra. Solo se comprueban las líneas nuevas o cambiadas, así que un problema antiguo nunca bloquea otra edición. Un cambio hecho a la vez desde otro dispositivo se rechaza y la app se actualiza.
- Borrar un repertorio lo quita de inmediato; el maestro puede **restaurarlo** durante 30 días.
- **Sala del maestro**: *Solicitudes* (aprobar o rechazar; «Invitado por X» si lo invitó un alumno), *Cuentas* (estado, repertorios propios y su límite, suspender o reactivar), y en cada repertorio su **actividad** (quién cambió qué y cuándo: líneas añadidas, alargadas, recortadas, movidas o borradas, capítulos, dueño, invitaciones, quitar, salir, borrado; los últimos 500 cambios) y su **dueño**: el maestro puede dar a un alumno un repertorio que ya existía para que lo edite y lo comparta él (quien ya lo tenía lo conserva) o devolverlo al maestro. Los repertorios nuevos del maestro se crean sin clave. Si una cuenta se borra, sus repertorios pasan al maestro.

## Finales

Torre y peón contra torre, para jugar y no para leer. Cada final es un **mapa**: la **niebla** cubre solo las casillas decisivas; las demás están a la vista desde el principio, en un gris que no llama la atención. Se coloca una pieza en una casilla de la niebla, se apuesta si el negro aguanta y se **demuestra contra Trayner**. Un mapa pide como mucho dos cosas: **ganar una y defender otra**. Con eso se ilumina y sale la regla en una frase.

- **Veinte mapas** en seis capítulos. Los cinco primeros van por lo que más se falla: los dos lados, el corte, peón de torre, Philidor y a un paso. **Philidor** va en sus tres tipos: el clásico de la sexta fila y los dos por abajo, con el rey en el lado corto o en el largo, donde hay que saber qué columna salva a la torre. El sexto, **El Torreón**, es el alto nivel: el rey blanco ya está en la sexta, junto a su peón, y hay que saber a qué lado va el negro (torre detrás o de lado, peón central o de alfil). El orden sale de 18.178 finales entre jugadores de 2400 o más (bases públicas, 1971–2026) revisados con tablas exactas: en cada grupo se dice en cuántas de cada 100 partidas alguien se equivoca.
- **Casillas decisivas** (`les`, 211 de 832): las de los dos lados de la línea donde cambia el resultado, o las más difíciles si no hay línea, entre las que más falla un jugador de 2200 simulado con Maia contra Trayner. Demostrada la primera, un botón lleva directo a la otra; con las dos, al siguiente final.
- **Colores**: nogal, tablas; musgo, gana el blanco, los dos con bisel; gris, lo que casi nadie falla; marco de oro, lo ya demostrado (`--fn-hold` y `--fn-win` en `src/styles.css`).
- **La colección**, como en el Atlas: un final iluminado es holográfico, aunque se vuelva a cubrir. Lo que se había iluminado antes, por zonas (`oldZones`) o por lecciones (`FIRST`), cuenta.
- **Dificultad** (de una a tres torres por mapa, `hard`): de cada 10 intentos de un 2200 cuidadoso en las casillas decisivas, cuántos fallan (unos 6, 8 y 9; los cortes están en 70 y 88 de cada 100). En el Philidor clásico se mide con un jugador que ya conoce sus dos pasos, como los de verdad: en las partidas reales falla en 14 de 663, y con el rey blanco ya en la sexta, en 52 de 575.
- **Seguir la ruta** (en orden) o **A la niebla** (al azar): eligen el siguiente final sin iluminar. «Siguiente final» sigue el modo elegido.
- **Desafío**, al final de la página: posiciones directas, sin decir qué final es, sin avisos y sin vuelta atrás; un fallo se dice al acabar la posición. Con blancas hay que coronar, dar mate o ganar la torre; con negras, aguantar 20 jugadas. Cada posición tiene su reloj: 2 minutos y 2 segundos más por jugada, solo el del jugador. Cuentan la triple repetición y las 50 jugadas. Cada capítulo iluminado abre su número (5 posiciones); con todos, el **Desafío final** (una de cada capítulo). Uno ya jugado sigue abierto aunque después entren mapas nuevos (`trialOpen`).
- **Cada regla se cumple en todas las casillas de su mapa**: un mapa solo entra si su frontera cabe en una frase, y `tests/finales.test.ts` lo comprueba casilla por casilla.
- **Fallo** es la jugada que cambia el resultado, nunca «no es la del libro». Se dice en qué jugada fue y cuáles lo mantenían, y se vuelve a ella. Ganar dando vueltas no vale: a la tercera repetición son tablas y se vuelve a la última jugada. La regla de las 50 jugadas solo cuenta en el Desafío.
- **Trayner juega siempre a tope** (`shared/tenacity.ts`), sin niveles. Primero, **nunca regala nada**: mientras tenga otra jugada, no deja que le tomen la torre o el peón, ni un mate, ni un jaque que gane la torre (las tablas solo dicen si gana el blanco, así que por sí solas no lo evitan). Después, no se deja ganar en dos o tres jugadas si puede resistir más, salvo que sea una trampa de verdad. Y entre las demás elige la que más hace fallar a un 2200, mirando varias jugadas adelante. Lo que jugaría una persona lo predice una red muy pequeña (`shared/tenacityNet.ts`, 48 KB) ajustada a Maia en 130.000 posiciones de este final. Piensa unos 0,7 s en un *worker* (`src/trayner-worker.ts`). Medido con la distancia exacta a la victoria, aguanta el 92 % de lo máximo posible (la primera versión, el 74 %).
- **Fin anticipado**: cuando lo que queda no se falla (el blanco gana algo a la fuerza en dos jugadas, o el negro ya no corre peligro), la partida termina ahí (`isEasy`).
- **Academia**: el plan de cada bando; al demostrar una casilla sale el suyo, y con el final iluminado, la regla. Los textos son propios, no de libros.
- **Partidas reales**: tres por mapa (60), en el momento en que uno de los dos dejó escapar el resultado. Se muestran con el peón blanco y en la mitad izquierda, y se avisa si el tablero está girado respecto a la partida.
- **Relámpago**: ocho posiciones de los mapas ya completos, solo «aguanta» o «cae», con reloj.
- **Progreso**: se guarda en el dispositivo y, con cuenta, en el servidor (`GET`/`PUT /api/endings`, `tr:end:<cuenta>`); dos dispositivos se juntan quedándose con lo mejor de cada uno. Se borra con la cuenta. No depende del repertorio abierto.

**Cómo está hecho.** `shared/rookEnding.ts` es el árbitro (reglas y valor de cada posición); `shared/tenacity.ts`, las jugadas de Trayner; `shared/endingsData.ts`, los mapas y las partidas; `shared/endings.ts`, el progreso. Las tablas están en `assets/finales/` (5,2 MB, un archivo por casilla de peón, comprimidos): cada mapa descarga solo las casillas que necesita y quedan en la caché del navegador. Guardan el valor con el turno del negro; con el turno del blanco se deduce mirando una jugada más. Los peones van en las columnas a–d; el otro lado se refleja.

## Preparación de torneo

Un tipo de repertorio (*Nuevo repertorio › Tipo*; `tournament` en el repertorio, se fija al crearlo) para practicar antes de una ronda, no para construir teoría:

- **Varias defensas juntas**: dos respuestas tuyas a la misma posición no son una contradicción, ni al importar, ni en el editor, ni en el servidor (`problems(…, free)`). Las líneas repetidas o contenidas en otra se siguen quitando. No hay Depuración, ni variantes no consideradas, ni orden indistinto, ni orden por probabilidad.
- **Una línea por carpeta** (`shared/tourney.ts`, `src/ui/Tourney.tsx`): cada partida del PGN es una carpeta. Entra su línea principal, **cortada cuando ya tiene la forma que nombra el título** (la última jugada nombrada, en español o inglés) y tu respuesta, no antes de la jugada 10 (salvo que el archivo acabe antes o siga un error del rival) y sin dejar un jaque, una recaptura o una pieza colgando a medias; si varias carpetas comparten el tronco, llega hasta lo que las distingue. Con − y + se mueve el corte. Los umbrales están en `TOURNEY`.
- **Lo dudoso se ofrece aparte** (*Añadir también*): otras jugadas del rival dentro de la carpeta que no estén marcadas como error ni las cubra otra carpeta, y una jugada tuya con «!» cuando la principal no lo tiene. Por defecto no entra ninguna. Un capítulo por apertura (máximo 10), con nombre editable.
- **Texto Cristalizador** (`shared/crystalText.ts`): un texto que dice qué conservar del PGN, escrito por el jugador o por el análisis que generó el PGN. Se lee con reglas, sin IA, en español o inglés; el mismo texto da siempre las mismas líneas.
  - *Reglas generales* (opcionales): `"A fondo" = hasta la jugada 15`, `"Breve" = hasta la jugada 10-12`, `como mucho dos alternativas … por posición`. Sin ellas valen las de `TEXT`.
  - *Secciones*: `PRIORIDAD 1. Escandinava (Rival)`; cada una es un capítulo. Dentro, una línea sin guion sitúa la posición (`Rossolimo, 1.e4 c5 2.Cf3 Cc6 3.Ab5 d6 4.O-O Ad7:`) y las de guion piden líneas (`- A fondo: 8.c4 Cb6, con 9.Cc3 y 9.d5.`). También `Fuera 3...Ag4`, `(sin ...a6 en la jugada 5)`, `siempre ...Cxd5`, `en esa misma posición`, `solo lo que empieza con 1.Cf3 o transpone desde ahí`, una estructura (`b3, g3 y c4 contra ...Cf6, ...g6`) y `Excepción …`.
  - El PGN se mira como un grafo de posiciones: dos carpetas que llegan a la misma por otro orden son una. En cada sección hay una sola jugada propia por posición: la del texto y, si no la dice, la principal de la carpeta. Solo entran jugadas del texto y del PGN; el paso de una carpeta a otra se avisa en la fila.
  - Si no caben, sale primero la última prioridad, y las alternativas antes que las líneas. Lo que no se entiende, no está en el PGN o contradice otra jugada se dice frase a frase, y también las carpetas sin usar.
- **Comentarios**: la línea guarda los del PGN (`Line.notes`, por media jugada, sin las salidas de motores) y el visor de la Biblioteca los muestra.
- **Al entrenar y en el Netero**, la jugada de otra de tus líneas en esa posición no es un fallo: se devuelve y se avisa (`forkRule`). El tiempo pensado hasta ahí no cuenta.
- **Desde la posición** (en la tarjeta de *Comenzar partida*): la partida contra el bot empieza donde acaba la línea, sin repetirla. Se recuerda por repertorio en el dispositivo (`prefs.fromPosition`).

## Depuración del repertorio

Las dos revisiones de abajo (*Variantes no consideradas* y *Orden indistinto*) no corren al editar: corren al pulsar **Depuración del repertorio** en la Biblioteca, cuando se termina de subir o cambiar líneas.

- **Quién**: depura cualquiera que tenga el repertorio (también un *Visualizador*), siempre que haya algo nuevo que depurar. Los ajustes (puerta, ignoradas, órdenes) los cambian quien lo creó, sus colaboradores y el maestro desde la Sala (ver «Papeles»). El maestro es la clave maestra, no una cuenta de Lichess. Todos ven el último resultado.
- **Desde la Sala**: *Depurar los que no estén al día* recorre todos los repertorios (entrando como maestro) y depura, uno tras otro y en ese dispositivo, los que tienen cambios o se depuraron con reglas anteriores; necesita la cuenta de Lichess del dispositivo. Se puede *Detener* (termina la que está en curso); sin conexión con Lichess se detiene sola (el maestro no tiene cupo diario). Al final resume cuántos depuró, cuántos ya estaban al día y cuáles fallaron.
- **Cuándo**: un repertorio que nunca se depuró se depura solo al guardar sus líneas por primera vez. Después, el botón solo se activa si algo cambió desde la última depuración (líneas, desde dónde se analiza) o si quedó incompleta (Lichess no respondió, o se hizo con reglas anteriores, `DEP_RULES`: la 3 añade el peso de las líneas sin ceros y la respuesta del rival en el orden indistinto); si no, dice «Al día», y el servidor también rechaza una depuración sin cambios (`409 up_to_date`).
- **Lo compartido** (Lichess y la base de datos): una sola depuración consulta Lichess a la vez (las demás esperan su turno unos segundos; la guía de jugadas nunca espera), y cada cuenta puede hacer que Lichess responda 2.000 posiciones nuevas al día (`SHARED` en `server/core.ts`; lo que está en caché no cuenta). Al llegar al cupo, la depuración se detiene y al día siguiente sigue desde ahí. **El maestro no tiene cupo** (una sesión de la Sala o un repertorio entrado como maestro); el turno con Lichess sí lo respeta, para que Lichess no rechace a todos. La Sala muestra lo que cuesta el mes: depuraciones, posiciones nuevas y consultas a Lichess (dos por posición: maestros y Lichess), llamadas y tiempo del servidor, lo guardado en la base de datos, la media por depuración y las cuentas que más consultan. Stockfish y los cálculos corren siempre en el dispositivo de cada uno.
- **En segundo plano**: se puede seguir usando Traynsko (entrenar, otras pestañas, otro repertorio); arriba se ve «Depurando N %» y al terminar avisa con las brechas y grietas. Corre en el dispositivo de quien la pulsa: una a la vez, y se pierde si se cierra la app.
- **Teoría**: también consulta la base de maestros (solo esa) en las posiciones donde juegas tú, para marcar cada jugada tuya como principal, de curaduría o novedad (`lineTheory`), y cuántas partidas de maestros llegan al final de la línea. Va en los datos por línea de la depuración y se ve en la ficha del Atlas.
- **Orden indistinto**: primero pregunta al explorador por las posiciones tras cada candidata en los dos órdenes («respuestas del rival, N de M»), luego las variantes, y al final Stockfish comprueba solo las candidatas cuya respuesta del rival es igual.
- **Incremental**: las posiciones ya consultadas vuelven de la caché del servidor al momento y las candidatas de orden ya comprobadas (con la respuesta del rival) no se recalculan, así que depurar tras añadir una línea solo trabaja lo nuevo.
- **Estado**: «Sin depurar», «Depurado el …» o, si desde entonces cambiaron líneas o la puerta, «… · N líneas nuevas o cambiadas» (por huella de cada línea). El resultado se guarda en el servidor (`GET`/`POST /api/depuration`, `tr:dep:<repertorio>`, hasta 400 respuestas) con quién y cuándo; las brechas que no están ignoradas se cuentan en «Mis repertorios».
- **Ordenar la Biblioteca**: con los datos de la última depuración, la lista se puede ver como *Mi orden* (la de siempre, con conjuntos), *Más probable* (el peso de la línea en el repertorio: el producto de los porcentajes de las jugadas del rival desde la puerta hasta el final de la línea, en maestros o, si tienen pocas partidas, en Lichess, normalizado para que las líneas de cada color sumen el 100 %; una jugada del rival que nadie jugó cuenta como media partida, y en una posición sin partidas suficientes las líneas que salen de ella se reparten su peso a partes iguales) o *Más fuerte* (primero las más fuertes **del rival**: las que peor acaban para ti, las más críticas; Stockfish, 1 s en el dispositivo de quien depura, sobre la posición final). Es solo una vista: no se arrastra ni cambia conjuntos ni el orden de entrenamiento; las líneas nuevas o cambiadas desde la depuración van al final con «—». La puntuación de las líneas que no cambian se reutiliza en la siguiente depuración.

## Variantes no consideradas

En la Biblioteca, debajo de las líneas, las respuestas del rival que el repertorio no cubre según la última depuración, comparadas con lo que se juega (el mismo explorador de Lichess que la guía de jugadas: maestros y, donde tienen pocas partidas, jugadores de Lichess 1800+).

- **Puerta**: se analiza desde la última posición que comparten todas las líneas del repertorio (por color), así que lo anterior no cuenta (un repertorio de Grünfeld no pregunta por 1.e4). *Cambiar* recorre las líneas en un tablero y fija otra (*Analizar desde aquí*; *Usar el tronco común* la devuelve); se aplica en la próxima depuración. Con una sola línea no hay tronco: se pide marcarla. Nada se analiza más allá del final de cada línea.
- **Qué cuenta**: en cada posición, desde la puerta, en la que juega el rival y el repertorio tiene respuesta suya, las jugadas que llegan al 10 % de las partidas (mínimos: 10 partidas de maestros o 50 de Lichess en la posición; 3 o 10 en la jugada). No cuentan las que el repertorio juega ni las que llevan a una posición que ya tiene (transposición). Pasada una posición que las bases apenas conocen, sus continuaciones no se consultan.
- **Brecha** (rojo): la más jugada de la posición, o más jugada que alguna de las que cubres (en maestros; en Lichess si los maestros tienen pocas partidas). Ejemplo: en el Sistema Ruso (…6…Ae6 7.Db5+ Ad7) cubrir 8.Dxb7 y no 8.Db3. **Grieta** (ámbar): relevante, sin esa inversión. Dentro de cada nivel, por **alcance**: la probabilidad de llegar ahí desde la puerta según las elecciones del rival, por el porcentaje de la jugada. La primera brecha sale destacada como prioridad.
- **En gris** (plegadas): las que con tus jugadas vuelven a una posición del repertorio en pocas jugadas (*Transpone*) y las que están en otro repertorio tuyo, propio o compartido, del mismo color.
- **Acciones**: *Ver* (todos; tablero con la guía para explorarla), *Añadir respuesta* (dueño y colaboradores; abre el tablero de *Añadir líneas* en esa posición, con la guía, y guarda una línea nueva que debe tener al menos una jugada tuya tras la del rival) e *Ignorar* (dueño, colaboradores y maestro; pasa a «Ignoradas», de donde se restaura; hasta 300).
- **Descargar PGN** (todos): las brechas, las grietas o ambas (sin las ignoradas) como base de datos PGN, una partida por cada una: desde el inicio hasta la jugada del rival que falta, con un comentario de lo que dicen maestros y Lichess y, como variante, lo que juega el repertorio ahí (`gapsToPgn` en `src/lib/pgnOut.ts`). Para ChessBase o un estudio de Lichess.
- La depuración consulta el servidor por tandas (`POST /api/explorer/batch`, hasta 40 posiciones, con el token de Lichess de quien depura): lo que está en la caché (`tr:ex:*`) vuelve al momento y lo que falta se pide a Lichess de una en una durante 8 s por petición; si Lichess pide esperar, sigue al minuto.
- La puerta elegida y las ignoradas se guardan en el repertorio (`POST /api/coverage`, dueño, colaboradores o maestro). En «Mis repertorios» cada repertorio muestra sus brechas mientras sus líneas sigan siendo las depuradas. Los parámetros están en `COVERAGE` (`shared/coverage.ts`).

## Orden indistinto

Tu jugada siguiente adelantada una jugada (no más) no es error si es una trasposición directa: se llega exactamente a la misma posición, por el camino nada cambia para el rival, el rival responde igual en los dos órdenes y Stockfish las valora igual: al entrenar se marca «✓ Orden indistinto» con el orden del repertorio («En tu repertorio: 3.Nf3 y después 4.Nc3»), se sigue en tu orden y después se pide la jugada aplazada.

- **Candidatas** (`shared/order.ts`): en una posición donde el repertorio juega E, una jugada M que la misma línea juega en su jugada propia siguiente (`ORDER.window` = 1), si al jugarla antes las jugadas del rival siguen siendo legales, se llega a la misma posición (`reorder` en `shared/repertoire.ts`) y el cambio es **tranquilo** (`quietSwap`): en cada paso intermedio, el mismo material, los mismos jaques y las mismas piezas de cada bando que se pueden ganar que en la línea. Así no vale adelantar una captura (…cxd4 antes de …a6: el rival no recaptura), un peón que ataca una pieza a la que el rival no responde, ni una jugada a la que la línea respondía (una retirada sin motivo). Debe cumplirse en todas las líneas que juegan E ahí. Solo desde la puerta de *Variantes no consideradas*: antes, el orden define la apertura (en una Grünfeld, 1.c4 por 1.d4 sigue siendo error); las líneas que no pasan por una puerta marcada a mano no dan candidatas.
- **Respuesta del rival** (`judgeReplies`, `replyOk`): durante la depuración se pregunta al explorador por las dos posiciones tras E y tras M. Vale si en ambas la jugada principal del rival es la misma y la respuesta de la línea tiene una frecuencia parecida (la menor al menos el 75 % de la mayor, `ORDER.replyRatio`), con la misma base en las dos (maestros si ambas tienen partidas suficientes; si no, Lichess). Sin partidas suficientes en alguna, no se acepta.
- **Aceptadas**: siempre, si el repertorio ya tiene la otra orden (una línea que juega M ahí y después las mismas jugadas). Si no, solo las tranquilas, con la respuesta del rival igual y cuando Stockfish las comprobó (diferencia de 0,20 como máximo y profundidad 18 o más; 2 s por candidata, durante la depuración) y nadie la desactivó ni apagó «Aceptarlas». Las comprobaciones anteriores a esta regla (sin la respuesta del rival) no se aceptan hasta la próxima depuración. Las comprobaciones y los ajustes se guardan en el repertorio (`POST /api/order`) y llegan con el contenido a todos los que lo entrenan.
- **Al entrenar** (Entrenar con el color del repertorio, Netero y la fase de memoria de la Campaña): la jugada adelantada no cuenta como fallo ni impide el emblema. Dentro de la ventana solo cabe un cambio de orden. Si fallas la jugada aplazada, es un fallo de esa jugada. En Netero cada jugada conserva su nodo del orden del repertorio, así que la nota y los récords no cambian de definición; el autopiloto reproduce siempre el orden del repertorio y la sesión guardada recuerda el cambio de orden.
- **Biblioteca › Orden indistinto** (todos la ven): la lista, con su estado (las dos órdenes en el repertorio, vale con la frecuencia de la respuesta del rival en los dos órdenes y su diferencia, el rival responde otra cosa, la respuesta cambia de frecuencia, sin partidas suficientes, cambia la evaluación, sin evaluación fiable, pendiente de la próxima depuración); dueño, colaboradores y maestro tienen *Desactivar*/*Activar* en cada una y el interruptor *Aceptarlas*. Parámetros en `ORDER`.

## Compartir (como un estudio de Lichess)

- **Compartir** (Biblioteca, junto a *Repertorio*; en la Sala, en cada repertorio): se escriben uno o varios usuarios de Lichess. Quien ya usa Traynsko lo ve al instante en «Compartidos conmigo», sin aceptar nada; quien no ha entrado nunca lo ve en su primera entrada. Un usuario que no existe en Lichess se avisa y queda en la casilla para corregirlo.
- La invitación de un alumno **no aprueba** la cuenta: el maestro ve en *Solicitudes* «Invitado por X». La del maestro sí la aprueba (al momento o en su primera entrada).
- La lista muestra quién lo tiene (su papel y si ya lo abrió) y las invitaciones que esperan; **Quitar** deja fuera al instante (sus partidas y récords se conservan) y cancela una invitación pendiente. Hasta 100 personas por repertorio y 50 invitaciones al día por cuenta (el maestro sin límite diario).
- **Permitir copias** (por repertorio; activado en los de los alumnos, desactivado en los del maestro): un *Visualizador* puede **copiar** hasta 70 líneas a un repertorio propio (eligiendo capítulos y líneas) y **exportar PGN**. Un *Colaborador* siempre puede. La copia es independiente del original.
- Quien lo tiene puede **salir** del repertorio (Biblioteca › *Salir*).
- **Fin de las claves**: durante 14 días desde el despliegue (`tr:cfg.keysUntil`), una clave antigua sigue abriendo su repertorio, solo con una cuenta aprobada, y deja a esa cuenta invitada. La Sala muestra hasta cuándo, y permite *Alargar 7 días*, *Terminar ya* o reactivarlas. Después, `410 keys_retired`. Quien entró con una clave conserva el acceso.

## Papeles: Colaborador, Visualizador, Restringir

Quien tiene un repertorio es su dueño: lo edita y lo depura como quien lo creó. El maestro puede limitarlo por persona y por repertorio.

| | Entrenar y ver | Depurar | Líneas, capítulos, puerta, ignoradas, órdenes, copiar | Renombrar, compartir, permitir copias, borrar |
|---|---|---|---|---|
| Quien lo creó | ✓ | ✓ | ✓ | ✓ |
| **Colaborador** | ✓ | ✓ | ✓ | — |
| **Visualizador** | ✓ | ✓ | copiar solo si se permite | — |
| **Restringir** | fuera al instante (sus partidas se conservan) | | | |

- **Por defecto**: en los repertorios creados por una cuenta, todos son *Colaborador*; en los que el maestro crea en la Sala, *Visualizador* (su material no lo cambia nadie más sin permiso). En la Sala, cada repertorio tiene **Quien lo recibe** (*Colaborador* / *Visualizador*) para cambiar el de todos.
- **Por persona**: Sala › *Usuarios* › perfil: cada repertorio al que tiene acceso, con *Colaborador · Visualizador · Restringir* (también en la tabla *Personas* de cada repertorio). Lo puesto a una persona prevalece sobre el de todos; a quien lo creó no se le cambia aquí (se cambia su dueño).
- El servidor lo aplica en cada acción (`viewer_only` 403); cada cambio queda en la actividad del repertorio, con quién lo hizo. Quien lo creó ve el papel de cada persona en *Compartir*.
- Cada repertorio registra a cada persona que lo abre (su cuenta de Lichess; las entradas antiguas sin cuenta, con su nombre: esas solo entrenan). *Restringir* también lo quita de su «Compartidos conmigo».

## Trayner, el bot humano (por defecto)

- **Maia-3** (CSSLab, Universidad de Toronto), una red entrenada con partidas de Lichess, propone las jugadas que haría una persona del nivel elegido y con qué probabilidad. Recibe las últimas 8 posiciones de la partida.
- **Stockfish** puntúa esas jugadas dos veces: a poca profundidad (lo que esa persona ve sobre el tablero: 4 jugadas a 1800, 10 a 2800) y en profundidad (la verdad). Los errores visibles impropios del nivel (dejar una pieza, no ver un mate corto) se descartan; lo que no se ve apenas pesa en niveles bajos, así que a veces cae en una táctica profunda o no la encuentra, como una persona. Por encima de ~2350 el motor pesa cada vez más.
- El tiempo de reflexión depende de la posición: poco en una recaptura o una jugada obvia, más cuando hay varias opciones, algo más al salir de la línea; con poco reloj, rápido. El ajuste «Tiempo del bot» es la media.
- Escala: el nivel del deslizador (tipo FIDE) se pasa a la escala de Lichess blitz de Maia con `maiaElo()` en `src/lib/maia.ts`, el punto que hay que ajustar si se siente fuerte o débil.
- Todo corre en el dispositivo: la red (12 MB, `assets/maia/`) y ONNX Runtime Web (wasm) se descargan una vez en segundo plano y quedan en la caché del navegador. Si el dispositivo no puede cargarla, Trayner juega con Stockfish y Ajustes › Rival lo indica.
- Los ajustes antiguos pasan a Trayner una vez (versión 3 de los ajustes); los demás bots se pueden volver a activar en Ajustes › Rival › *Otros bots*.

## Tablas contra el bot

- Puedes ofrecer tablas en la partida. El bot acepta en finales simplificados o posiciones sin progreso si no está claramente mejor; al principio de una partida con piezas solo acepta si está peor.
- El bot ofrece tablas cuando la posición lleva varias jugadas igualada y no pasa nada (final sin damas o diez jugadas sin capturas ni movimientos de peón). Mover sin responder equivale a seguir jugando.

## Cuentas y Atlas

- **Entrar con Lichess** (OAuth2 + PKCE, sin registrar la app ni claves extra). El navegador obtiene el código; el servidor lo canjea y lee el nombre de usuario. No se piden permisos, así que el token no da acceso a nada privado: el servidor no lo guarda; vuelve al dispositivo, que solo lo usa para el explorador de aperturas de Lichess (que exige cuenta desde 2026) y lo revoca al cerrar sesión.
- La sesión de cuenta es un token firmado por el propio servidor (cabecera `X-Traynsko-User`), independiente de la clave de cada repertorio.
- **Emblemas**: completar una línea sin errores ni ayudas, empezando en la jugada 1, otorga su emblema. Se identifica por color + posición inicial + jugadas (no por el nombre): renombrar conserva el emblema; cambiar una jugada lo deja «a revalidar».
- **Mis partidas** (`src/ui/MyGames.tsx`): el registro de partidas es la última sección del Atlas. El pergamino de arriba a la derecha lleva a ella; se ven las 5 más recientes y «Ver todas». La lista se pide al acercarse, para no frenar el Atlas. Al terminar una partida, «Ver partida» la abre directamente sobre la pantalla en la que estás. Desde el visor también se analiza, con Trayner o en Lichess. El enlace antiguo `#games` lleva a la sección.
- **Atlas**: una colección de cartas. Cada línea es una carta con el nombre de la variante y su número arriba, el diagrama de su posición final y cómo se ganó. **Ganada con Netero**, la carta entera sale en grises (borde, halo y elecciones incluidos; sin holograma); **ganada en una partida** (Entrenar: la línea sin errores dentro de la partida contra el bot), a todo color y con holograma (se inclina al pasar el ratón). Las que faltan son siluetas («???») que solo muestran número y jugadas, y las que cambiaron salen apagadas hasta revalidarlas. Justo bajo el tablero, tus elecciones con su número de jugada (hasta tres, primero las novedades; «+N» si hay más): violeta **Novedad** (ningún maestro la jugó ahí), celeste **Curaduría** (no es la principal de los maestros); una leyenda sobre las cartas lo explica.
  - **Número** (como un Pokédex, `dexOrder` en `shared/atlas.ts`): el árbol de jugadas del capítulo, rama a rama, primero las ramas que el rival más juega; las líneas de una familia quedan juntas.
  - **Legendarias** (`metals` en `shared/atlas.ts`; sustituyen a la rareza), nueve entre las líneas del mismo color, solo con un borde más grueso que se difumina en un halo de su metal (también si están por descubrir), sin texto en la carta: **plata** para las 3 más frecuentes (el peso de la Depuración); de las demás, **oro** para las 3 más fuertes del rival (la peor evaluación final para ti: las más críticas); de las que quedan, **bronce** para las 3 más largas. Empates: frecuencia, luego fuerza, luego longitud (más jugadas, más peso). Sin depurar no hay legendarias (el bronce solo cambiaría al conocer las otras). La ficha dice por qué con su puesto: «Plata: la 2.ª línea que más te juegan del repertorio (pesa el 13 %)».
  - **Grises o color** (`Medal.games` en `shared/atlas.ts`): el servidor cuenta las veces que la línea salió perfecta dentro de una partida (`via: 'game'` al registrar la carta desde Entrenar; Netero manda `via: 'netero'`). Las cartas de antes de esto lo sacan una vez de las partidas guardadas: una partida que jugó la línea entera sin errores le da color.
  - **Ficha** al tocar una carta: sigue al puntero (o la inclinación del móvil); número, legendaria y por qué, peso en el repertorio, cuándo y cómo se ganó (no va en la cara: no ayuda a recordar la línea), partidas de maestros que llegan a su última posición conocida, evaluación final, dónde se separa de las demás, longitud, y la línea con tus jugadas coloreadas: celeste si no es la principal de los maestros (curaduría), violeta si ningún maestro la jugó ahí (novedad); subrayada la jugada donde se separa.
  - Arriba, el progreso (anillo, legendarias ganadas, las que faltan y cuántas ganadas con Netero esperan una partida para tomar color), el récord Netero y la racha; leyenda de bordes y elecciones; filtros *Todas / Ganadas / Por descubrir*; orden *Nº / Más probable / Más fuerte / Más larga*; «Set completo» al completar un capítulo. Debajo siguen la Campaña y los récords Netero por capítulo.
- Ya no se entra sin cuenta. En Ajustes, una cuenta puede reclamar las partidas antiguas guardadas con un nombre (de cuando había invitados) y borrar sus datos.

## Desarrollo

```bash
npm install
npm run dev        # servidor local en http://localhost:8790
npm test
npm run typecheck
```

Pruebas visuales (con `DEV_FAKE_LICHESS=1 npm run dev` en marcha, porque todo se usa con cuenta; requieren Python con Playwright). `qa_sharing.py` se corre **sin** `DEV_AUTO_APPROVE` (revisa la aprobación de la Sala y «Invitado por»); las demás funcionan con o sin él:

```bash
cd tests
python3 qa_board.py  /tmp/qa   # piezas exactas tras cambiar de pestaña, redimensionar y girar
python3 qa_layout.py /tmp/qa   # móviles, tabletas y escritorio, en vertical y horizontal
python3 qa_hint.py   /tmp/qa   # la flecha de ayuda desaparece cuando debe
python3 qa_flow.py   /tmp/qa   # «Comenzar partida», engranaje, color contrario, portada, Biblioteca, claves de transición, salir
python3 qa_sharing.py /tmp/qa  # compartir: solo Lichess, invitar, «Nuevo», copiar, exportar, quitar, salir, claves, Sala
python3 qa_library.py /tmp/qa  # Biblioteca: conjuntos, arrastrar (ratón y dedo), búsqueda por jugada, solo estas, otro dispositivo
python3 qa_order.py  /tmp/qa   # líneas al azar o en orden: engranaje, Biblioteca, saltar, recargar, vuelta completa
python3 qa_crystal.py /tmp/qa [otro.pgn]  # Cristalizar PGN: material, tus jugadas, selección (Lichess simulado), retomar, guardar, móviles
python3 qa_viewer.py /tmp/qa   # visor de líneas de la Biblioteca y constructor con cursor
python3 qa_games.py  /tmp/qa   # Mis partidas en el Atlas: pergamino, 5 últimas y «Ver todas», borrar, enlace antiguo, siete idiomas, «Ver partida» al terminar
python3 qa_trayner.py /tmp/qa  # Trayner: carga de la red, jugadas humanas, tiempo variable, ajustes antiguos, sin red
npx esbuild tests/harness/maia-probe.ts --bundle --format=iife --outfile=.dev/maia-probe.js
python3 qa_maia_ref.py         # la red en el navegador frente a la referencia en Python (tests/fixtures/maia_ref.json)
```

Modo Netero y Campaña, con Lichess simulado (el código devuelto se toma como nombre de usuario; `DEV_AUTO_APPROVE=1` aprueba las cuentas nuevas sin pasar por la Sala; también se simula el explorador, con `DEV_FAKE_EXPLORER=busy|token` para sus errores):

```bash
DEV_FAKE_LICHESS=1 DEV_AUTO_APPROVE=1 npm run dev
python3 tests/qa_netero.py /tmp/qa     # sesión con un fail y su repetición, pausa, continuar tras recargar, récord y comparación, Forja (brasas, tarjeta y sesión), visor, repetir errores, Atlas, móviles
python3 tests/qa_netero_auto.py /tmp/qa  # autopiloto: tronco largo que avanza solo, repetición cerca del fallo, indicador en móvil
python3 tests/qa_finales.py /tmp/qa   # Finales: los mapas con una casilla ganada y otra defendida, ruta y niebla, partidas reales, triple repetición, Desafío con su reloj, Relámpago, otro dispositivo, 12 tamaños, siete idiomas (`--quick`: 3 mapas)
python3 tests/qa_campaign.py /tmp/qa   # Campaña: memoria, partida desde el final de la línea, continuar tras recargar, resultado y su análisis, Atlas, Top 3 con dos cuentas, móviles
python3 tests/qa_review.py /tmp/qa   # Analizar con Trayner: ideas con su evaluación, la partida con sus signos y sus hitos, el resumen y su carta; ningún botón sin efecto; lo calculado que no se repite; reabierta, a medias, sin errores, sin motor, sin Maia, siguiendo una partida de Entrenar, cuatro tamaños, siete idiomas (`--quick`: uno)
```

Tablas en un final de torres (con `DEV_FAKE_LICHESS=1 npm run dev` en marcha):

```bash
python3 tests/e2e_draws.py /tmp/qa
```

Copia de seguridad de la base (antes de desplegar un cambio que toque datos guardados):

```bash
vercel env pull .env.local
node --env-file=.env.local scripts/backup.mjs dump                 # todas las claves tr:* a backup-FECHA.json
node --env-file=.env.local scripts/backup.mjs restore archivo.json --yes
```

## Idiomas

La interfaz está en español, inglés, catalán, francés, alemán, italiano y rumano (la Sala del maestro, el PGN exportado y los mensajes del servidor con datos variables siguen en español). La primera vez se usa el idioma del navegador y luego el que se elija en Ajustes, que se guarda en el dispositivo.

- El texto en español es la clave: `tr('Ajustes')` devuelve el texto tal cual en español y la traducción en otro idioma. Los huecos son posicionales (`tr('Hay {0} líneas', n)`); `tx` admite elementos como argumentos y `plural(n, 'línea', 'líneas')` pone el número y el sustantivo.
- Las traducciones están en `src/lib/lang/{en,ca,fr,de,it,ro}.ts` (clave → texto). Si falta una clave, se ve el español. En rumano, `{0|variante}` pone «de» entre el número y el sustantivo desde 20.
- Un texto fuera de una función (una tabla, una constante) se marca con `tl('…')` y se traduce al usarlo con `tr(x)`.
- `npm run i18n:check` (también dentro de `npm test`) comprueba que todos los textos del código estén en los seis diccionarios, que no sobren y que los huecos coincidan.
- Los nombres propios (Traynsko, Netero, Trayner, Lichess, Atlas, Stockfish, los bots) no se traducen.

## Estructura

| Carpeta | Contenido |
|---|---|
| `src/` | Aplicación (Preact, chessground, chess.js), estilos, motor y bots |
| `server/` | API: contenidos, sesiones y registro de partidas |
| `shared/` | Tipos comunes |
| `dev/` | Servidor local con datos en memoria |
| `tests/` | Pruebas (`npm test`, también revisadas por `tsc`) y comprobaciones en el navegador (`qa_*.py`) |
| `scripts/` | Herramientas: comprobación de traducciones (`i18n_keys.mjs`), copia de seguridad (`backup.mjs`), rivales, red de Maia, piezas centradas y sonidos |
| `.github/workflows/` | CI: `tsc`, compilación y pruebas en cada PR y en `main` |

## Licencias

GPL-3.0-or-later, porque incluye Stockfish (GPLv3) y chessground (GPLv3). Piezas cburnett (GPLv2+), sonidos de Kenney (CC0), fuentes Cinzel y Alegreya Sans (OFL). La red de Trayner es Maia-3 del CSSLab bajo AGPL-3.0 (detalles y procedencia en `assets/maia/NOTICE.md`); ONNX Runtime Web (MIT).

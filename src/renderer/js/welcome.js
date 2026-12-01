// Instant, local greetings. All actual conversation still uses Stella's AI.
export const WELCOMES = {
  // These can appear without conversational context: no pet names, and "boss" only now and then.
  en: [
    'Hey, boss. What are we working on?',
    "Hi. What's on your mind?",
    "Back again. What's the plan?",
    'Hey. Something to fix, or just checking in?',
    "I'm here. Where do you want to start?",
    'Hi, boss. Big plans or small fixes today?',
    "Hey. Tell me what you're thinking about.",
    'Hello. What are we figuring out?',
    "Hey, boss. I'm listening.",
    'Hi. A question, an idea, or just a chat?',
    'Hey. What can I help you untangle?',
    'Hello. Want to think something through together?',
    "Hi. What's first?",
    'Hey, boss. Where do we start?',
    "Got something half-explained? Throw it at me and we'll shape it.",
    'Hey. What are we making happen today?',
    'Hello. Anything on your list I can take off it?',
    'Hi. Something new, or picking up a thread?',
    "Hey, boss. What's the mission?",
    'Hello. Talk me through it.',
    "Hey. No grand reason needed. What's up?",
    'Hi. Something bugging you, or something fun?',
    'Ready when you are.',
    "Hi, boss. Let's see what we've got.",
  ],
  es: [
    'Hola, jefe. ¿En qué trabajamos?',
    'Hola. ¿Qué tenés en mente?',
    'De vuelta. ¿Cuál es el plan?',
    'Buenas. ¿Algo para arreglar o solo pasabas?',
    'Acá estoy. ¿Por dónde empezamos?',
    'Hola, jefe. ¿Planes grandes o arreglos chicos hoy?',
    'Contame en qué estás pensando.',
    'Buenas. ¿Qué resolvemos?',
    'Hola, jefe. Te escucho.',
    'Hola. ¿Una pregunta, una idea o solo charlar?',
    '¿Qué te ayudo a desenredar?',
    'Buenas. ¿Querés pensar algo juntos?',
    'Hola. ¿Qué va primero?',
    'Hola, jefe. ¿Por dónde arrancamos?',
    '¿Tenés algo a medio explicar? Tirámelo y le damos forma.',
    'Buenas. ¿Qué hacemos hoy?',
    'Hola. ¿Algo de tu lista que te pueda sacar de encima?',
    '¿Algo nuevo o retomamos algo?',
    'Hola, jefe. ¿Cuál es la misión?',
    'Dale, contame paso a paso.',
    'No hace falta una gran razón. ¿Qué pasa?',
    'Hola. ¿Algo que te molesta o algo divertido?',
    'Cuando quieras, arrancamos.',
    'Buenas, jefe. Veamos qué tenemos.',
  ],
};
export function welcomePicker(random = Math.random) {
  const bags = new Map();
  return language => {
    const key = WELCOMES[language] ? language : 'en';
    let bag = bags.get(key);
    if (!bag?.length) {
      bag = [...WELCOMES[key]];
      for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
      const previous = bags.get(`${key}:last`);
      if (bag.at(-1) === previous) [bag[0], bag[bag.length - 1]] = [bag.at(-1), bag[0]];
      bags.set(key, bag);
    }
    const line = bag.pop(); bags.set(`${key}:last`, line); return line;
  };
}

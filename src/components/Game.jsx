import { useEffect, useRef, useState } from 'react';

const STARTING_WORD = 'APPLE';
const TURN_TIME_LIMIT = 10;
const DEFAULT_PLAYERS = [
  { id: 1, name: 'Player 1', score: 0 },
  { id: 2, name: 'Player 2', score: 0 },
];
const PLAYER_COUNTS = Array.from({ length: 9 }, (_, index) => index + 2);

function getInitialRoomId() {
  if (typeof window === 'undefined') {
    return '';
  }

  return new URLSearchParams(window.location.search).get('room')?.toUpperCase() || '';
}

function makeRoomId() {
  const randomPart = Math.random().toString(36).slice(2, 8).toUpperCase();
  return randomPart.padEnd(6, '0');
}

function getPlayerName(name, index) {
  return name.trim() || `Player ${index + 1}`;
}

async function checkDictionaryWord(word) {
  const response = await fetch(
    `https://api.datamuse.com/words?sp=${encodeURIComponent(word.toLowerCase())}&max=1`,
  );

  if (!response.ok) {
    throw new Error('Word lookup failed');
  }

  const entries = await response.json();
  return entries[0]?.word?.toUpperCase() === word;
}

function Game() {
  const [gameMode, setGameMode] = useState('multi');
  const [players, setPlayers] = useState(DEFAULT_PLAYERS);
  const [currentPlayer, setCurrentPlayer] = useState(0);
  const [currentWord, setCurrentWord] = useState(STARTING_WORD);
  const [usedWords, setUsedWords] = useState([]);
  const [trail, setTrail] = useState([]);
  const [answer, setAnswer] = useState('');
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState('');
  const [gameResult, setGameResult] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isCheckingWord, setIsCheckingWord] = useState(false);
  const [timeLeft, setTimeLeft] = useState(TURN_TIME_LIMIT);
  const [turnNumber, setTurnNumber] = useState(0);
  const [roomId, setRoomId] = useState(getInitialRoomId);
  const [isHost, setIsHost] = useState(false);
  const [playerId, setPlayerId] = useState('');
  const [roomStatus, setRoomStatus] = useState(getInitialRoomId() ? 'Connecting…' : 'Offline');
  const [roomName, setRoomName] = useState('Player 1');
  const [copyLabel, setCopyLabel] = useState('Copy invite link');
  const turnDeadlineRef = useRef(0);
  const socketRef = useRef(null);
  const submitWordRef = useRef(null);
  const roomNameRef = useRef(roomName);
  const isOnline = Boolean(roomId);

  roomNameRef.current = roomName;

  const startingLetter = currentWord.at(-1);
  const activePlayer = players[currentPlayer];
  const inviteUrl = roomId && typeof window !== 'undefined'
    ? `${window.location.protocol}//${import.meta.env.VITE_PUBLIC_HOST || window.location.hostname}${import.meta.env.VITE_CLIENT_PORT ? `:${import.meta.env.VITE_CLIENT_PORT}` : window.location.port ? `:${window.location.port}` : ''}${window.location.pathname}?room=${roomId}`
    : '';

  function sendRoomMessage(message) {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify(message));
    }
  }

  function sendGameState(state) {
    if (isOnline && isHost) {
      sendRoomMessage({ type: 'sync', state });
    }
  }

  function applyRemoteState(state) {
    setGameMode(state.gameMode);
    setPlayers(state.players);
    setCurrentPlayer(state.currentPlayer);
    setCurrentWord(state.currentWord);
    setUsedWords(state.usedWords);
    setTrail(state.trail);
    setMessage(state.message);
    setMessageType(state.messageType);
    setGameResult(state.gameResult);
    setIsPlaying(state.isPlaying);
    setTurnNumber(state.turnNumber);
    setIsCheckingWord(false);
  }

  function createRoom() {
    const nextRoomId = makeRoomId();
    window.history.replaceState({}, '', `?room=${nextRoomId}`);
    setGameMode('multi');
    setIsHost(true);
    setRoomStatus('Connecting…');
    setRoomId(nextRoomId);
  }

  async function copyInviteLink() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopyLabel('Link copied!');
      window.setTimeout(() => setCopyLabel('Copy invite link'), 1800);
    } catch {
      setCopyLabel('Copy failed');
    }
  }

  function updateRoomName(event) {
    const name = event.target.value;
    setRoomName(name);
    setPlayers((currentPlayers) => currentPlayers.map((player) => (
      player.id === playerId ? { ...player, name } : player
    )));
    if (playerId) {
      sendRoomMessage({ type: 'rename', name });
    }
  }

  function updatePlayerName(id, name) {
    setPlayers((currentPlayers) => currentPlayers.map((player) => (
      player.id === id ? { ...player, name } : player
    )));
    if (isOnline && id === playerId) {
      setRoomName(name);
      sendRoomMessage({ type: 'rename', name });
    }
  }

  function changePlayerCount(event) {
    const count = Number(event.target.value);

    setPlayers((currentPlayers) => Array.from({ length: count }, (_, index) => ({
      id: index + 1,
      name: currentPlayers[index]?.name || `Player ${index + 1}`,
      score: 0,
    })));
  }

  useEffect(() => {
    if (!roomId) {
      return undefined;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const roomServerPort = import.meta.env.VITE_ROOM_SERVER_PORT;
    const serverUrl = import.meta.env.VITE_ROOM_SERVER_URL
      || (roomServerPort
        ? `${protocol}://${window.location.hostname}:${roomServerPort}`
        : `${protocol}//${window.location.host}`);
    const socket = new WebSocket(serverUrl);
    socketRef.current = socket;
    setRoomStatus('Connecting…');

    socket.addEventListener('open', () => {
      setRoomStatus('Connected');
      sendRoomMessage({
        type: isHost ? 'create' : 'join',
        roomId,
        name: roomNameRef.current,
      });
    });

    socket.addEventListener('message', (event) => {
      const data = JSON.parse(event.data);

      if (data.type === 'roomReady') {
        setPlayerId(data.playerId);
        setIsHost(data.role === 'host');
        setPlayers(data.players);
        const me = data.players.find((player) => player.id === data.playerId);
        if (me) {
          setRoomName(me.name);
        }
      }

      if (data.type === 'players') {
        setPlayers(data.players);
        const me = data.players.find((player) => player.id === playerId);
        if (me) {
          setRoomName(me.name);
        }
      }

      if (data.type === 'gameState') {
        applyRemoteState(data.state);
      }

      if (data.type === 'playerAction' && isHost && data.action === 'submit') {
        submitWordRef.current?.(data.word, data.playerId);
      }

      if (data.type === 'roomError') {
        setRoomStatus(data.message);
      }
    });

    socket.addEventListener('error', () => setRoomStatus('Connection failed'));
    socket.addEventListener('close', () => {
      if (socketRef.current === socket) {
        setRoomStatus('Disconnected');
      }
    });

    return () => {
      socket.close();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [roomId, isHost]);

  function loseOnTimeout() {
    if (isOnline && !isHost) {
      return;
    }

    const loser = gameMode === 'multi' ? activePlayer.name : 'You';
    const result = gameMode === 'multi'
      ? `${loser} loses — time ran out!`
      : 'You lose — time ran out!';

    setTimeLeft(0);
    setGameResult(result);
    setMessage(`${loser} ran out of time. ${result}`);
    setMessageType('error');
    setAnswer('');
    setIsCheckingWord(false);
    setIsPlaying(false);
    sendGameState({
      gameMode,
      players,
      currentPlayer,
      currentWord,
      usedWords,
      trail,
      message: `${loser} ran out of time. ${result}`,
      messageType: 'error',
      gameResult: result,
      isPlaying: false,
      turnNumber,
    });
  }

  useEffect(() => {
    if (!isPlaying) {
      setTimeLeft(TURN_TIME_LIMIT);
      return undefined;
    }

    turnDeadlineRef.current = Date.now() + TURN_TIME_LIMIT * 1000;
    setTimeLeft(TURN_TIME_LIMIT);

    const intervalId = window.setInterval(() => {
      setTimeLeft((currentTime) => Math.max(currentTime - 1, 0));
    }, 1000);
    const timeoutId = isOnline && !isHost
      ? undefined
      : window.setTimeout(loseOnTimeout, TURN_TIME_LIMIT * 1000);

    return () => {
      window.clearInterval(intervalId);
      if (timeoutId) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [isPlaying, turnNumber]);

  function startGame() {
    if (isOnline && !isHost) {
      return;
    }

    const resetPlayers = players.map((player, index) => ({
      ...player,
      name: getPlayerName(player.name, index),
      score: 0,
    }));

    setPlayers(resetPlayers);
    setCurrentPlayer(0);
    setCurrentWord(STARTING_WORD);
    setUsedWords([STARTING_WORD]);
    setTrail([{ word: STARTING_WORD, playerId: null }]);
    setAnswer('');
    setGameResult('');
    setMessage(
      gameMode === 'multi'
        ? `${resetPlayers[0].name} is up first! Find a word that starts with E.`
        : 'You’re up first! Find a word that starts with E.',
    );
    setMessageType('success');
    const nextTurnNumber = turnNumber + 1;
    setTurnNumber(nextTurnNumber);
    setIsPlaying(true);
    sendGameState({
      gameMode,
      players: resetPlayers,
      currentPlayer: 0,
      currentWord: STARTING_WORD,
      usedWords: [STARTING_WORD],
      trail: [{ word: STARTING_WORD, playerId: null }],
      message: gameMode === 'multi'
        ? `${resetPlayers[0].name} is up first! Find a word that starts with E.`
        : 'You’re up first! Find a word that starts with E.',
      messageType: 'success',
      gameResult: '',
      isPlaying: true,
      turnNumber: nextTurnNumber,
    });
  }

  async function submitWord(rawAnswer, submittingPlayerId = activePlayer?.id) {
    if (!isPlaying || isCheckingWord || !activePlayer) {
      return;
    }

    if (isOnline && submittingPlayerId !== activePlayer.id) {
      setMessage(`It’s ${activePlayer.name}’s turn. Please wait.`);
      setMessageType('error');
      return;
    }

    if (isOnline && !isHost) {
      sendRoomMessage({ type: 'action', action: 'submit', word: rawAnswer, playerId: submittingPlayerId });
      setAnswer('');
      setMessage('Answer sent to the host…');
      setMessageType('success');
      return;
    }

    const word = rawAnswer.trim().toUpperCase();

    if (!word) {
      setMessage('Type a word before you submit.');
      setMessageType('error');
      return;
    }

    if (!/^[A-Z]+$/.test(word)) {
      setMessage('Enter a word using letters only.');
      setMessageType('error');
      return;
    }

    if (word[0] !== startingLetter) {
      setMessage(`Oops! Your word needs to start with ${startingLetter}.`);
      setMessageType('error');
      return;
    }

    if (usedWords.includes(word)) {
      setMessage('You already used that word. Pick a new one!');
      setMessageType('error');
      return;
    }

    if (Date.now() >= turnDeadlineRef.current) {
      loseOnTimeout();
      return;
    }

    setIsCheckingWord(true);

    try {
      const isValidWord = await checkDictionaryWord(word);

      if (Date.now() >= turnDeadlineRef.current || !isPlaying) {
        return;
      }

      if (!isValidWord) {
        setMessage('That word was not found in the English dictionary. Try another one!');
        setMessageType('error');
        return;
      }

      const nextUsedWords = [...usedWords, word];
      const nextTrail = [...trail, { word, playerId: activePlayer.id }];
      const nextPlayers = players.map((player, index) => (
        index === currentPlayer ? { ...player, score: player.score + 1 } : player
      ));
      const nextPlayerIndex = gameMode === 'multi'
        ? (currentPlayer + 1) % nextPlayers.length
        : 0;

      setPlayers(nextPlayers);
      setCurrentWord(word);
      setUsedWords(nextUsedWords);
      setTrail(nextTrail);
      setAnswer('');
      setCurrentPlayer(nextPlayerIndex);
      setTurnNumber((currentTurn) => currentTurn + 1);
      setMessage(
        gameMode === 'multi'
          ? `${word} accepted! ${nextPlayers[nextPlayerIndex].name}, you’re up — start with ${word.at(-1)}.`
          : `Great job! Now find a word that starts with ${word.at(-1)}.`,
      );
      setMessageType('success');
      sendGameState({
        gameMode,
        players: nextPlayers,
        currentPlayer: nextPlayerIndex,
        currentWord: word,
        usedWords: nextUsedWords,
        trail: nextTrail,
        message: gameMode === 'multi'
          ? `${word} accepted! ${nextPlayers[nextPlayerIndex].name}, you’re up — start with ${word.at(-1)}.`
          : `Great job! Now find a word that starts with ${word.at(-1)}.`,
        messageType: 'success',
        gameResult,
        isPlaying: true,
        turnNumber: turnNumber + 1,
      });
    } catch {
      if (Date.now() < turnDeadlineRef.current && isPlaying) {
        setMessage('We could not check that word right now. Please try again.');
        setMessageType('error');
      }
    } finally {
      setIsCheckingWord(false);
    }
  }

  submitWordRef.current = submitWord;

  function submitAnswer(event) {
    event.preventDefault();
    submitWord(answer, isOnline ? playerId : activePlayer?.id);
  }

  return (
    <main className="game-shell">
      <header className="hero">
        <div className="hero-mark" aria-hidden="true">
          <span>W</span>
          <span>C</span>
        </div>
        <div>
          <p className="eyebrow">A playful word puzzle</p>
          <h1>Word Chain</h1>
          <p className="hero-copy">Follow the letters and build a chain of words!</p>
        </div>
      </header>

      <section className="game-card" aria-label="Word chain game">
        <div className="setup-panel">
          <div className="setup-heading">
            <div>
              <p className="section-label">Game setup</p>
              <h2>Choose how to play</h2>
            </div>
            {gameMode === 'multi' && <span className="local-badge">{isOnline ? 'Online room' : 'Pass &amp; play'}</span>}
          </div>
          <div className={`room-panel ${isOnline ? 'room-active' : ''}`}>
            {isOnline ? (
              <>
                <div className="room-panel-heading">
                  <div>
                    <strong>Room {roomId}</strong>
                    <small>{isHost ? 'You are the host' : 'You joined the room'} · {roomStatus}</small>
                  </div>
                  <span className={`room-status ${roomStatus === 'Connected' ? 'connected' : ''}`}>
                    <span aria-hidden="true" />
                    {roomStatus}
                  </span>
                </div>
                <label className="room-name-field" htmlFor="room-player-name">
                  <span>Your name</span>
                  <input
                    id="room-player-name"
                    type="text"
                    value={roomName}
                    onChange={updateRoomName}
                    maxLength={18}
                    disabled={isPlaying}
                  />
                </label>
                <div className="invite-row">
                  <input type="text" value={inviteUrl} readOnly aria-label="Invite link" />
                  <button type="button" onClick={copyInviteLink}>{copyLabel}</button>
                </div>
                <p className="room-help">
                  {isHost ? 'Share this link with your friends, then start when everyone has joined.' : 'You are in the room. Wait for the host to start the game.'}
                </p>
              </>
            ) : (
              <button className="create-room-button" type="button" onClick={createRoom}>
                <span aria-hidden="true">＋</span>
                Create online room
              </button>
            )}
          </div>
          <div className="mode-picker" role="group" aria-label="Game mode">
            <button
              className={`mode-button ${gameMode === 'multi' ? 'selected' : ''}`}
              type="button"
              onClick={() => setGameMode('multi')}
              disabled={isPlaying || isOnline}
            >
              <span aria-hidden="true">♟</span>
              <span>
                <strong>{players.length} players</strong>
                <small>{isOnline ? 'Share a link with friends' : 'Take turns on one screen'}</small>
              </span>
            </button>
            <button
              className={`mode-button ${gameMode === 'solo' ? 'selected' : ''}`}
              type="button"
              onClick={() => setGameMode('solo')}
              disabled={isPlaying || isOnline}
            >
              <span aria-hidden="true">★</span>
              <span>
                <strong>Solo</strong>
                <small>Practice your chain</small>
              </span>
            </button>
          </div>
          {gameMode === 'multi' && !isOnline && (
            <>
              <label className="player-count-field" htmlFor="player-count">
                <span>Number of players</span>
                <select
                  id="player-count"
                  value={players.length}
                  onChange={changePlayerCount}
                  disabled={isPlaying || isOnline}
                >
                  {PLAYER_COUNTS.map((count) => (
                    <option value={count} key={count}>{count} players</option>
                  ))}
                </select>
              </label>
              <div className="player-fields">
                {players.map((player, index) => (
                  <label className="player-field" htmlFor={`player-${player.id}`} key={player.id}>
                    <span className={`player-dot player-${index + 1}`} aria-hidden="true" />
                    <span className="sr-only">Player {index + 1} name</span>
                    <input
                      id={`player-${player.id}`}
                      type="text"
                      value={player.name}
                      onChange={(event) => updatePlayerName(player.id, event.target.value)}
                      disabled={isPlaying || (isOnline && player.id !== playerId)}
                      maxLength={18}
                      aria-label={`Player ${index + 1} name`}
                    />
                  </label>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="game-topline">
          <div className={`round-label ${isPlaying ? 'playing' : ''}`}>
            <span className="status-dot" aria-hidden="true" />
            {isPlaying ? (gameMode === 'multi' ? `${activePlayer.name}'s turn` : 'Your turn') : (gameResult || 'Ready to play')}
          </div>
          {gameMode === 'solo' ? (
            <div className="score-pill" aria-label={`Score: ${players[0].score}`}>
              <span className="star" aria-hidden="true">★</span>
              <span>Score</span>
              <strong>{players[0].score}</strong>
            </div>
          ) : (
            <div className="scoreboard" aria-label="Player scores">
              {players.map((player, index) => (
                <div className={`player-score ${isPlaying && index === currentPlayer ? 'active' : ''}`} key={player.id}>
                  <span className={`player-dot player-${index + 1}`} aria-hidden="true" />
                  <span className="player-name">{player.name}</span>
                  <strong>{player.score}</strong>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="current-word-panel">
          <p className="section-label">Current word</p>
          <div className="current-word">{currentWord}</div>
          <div className="letter-prompt">
            <span>Start with</span>
            <strong>{startingLetter}</strong>
          </div>
          {isPlaying && (
            <div
              className={`timer ${timeLeft <= 2 ? 'warning' : ''}`}
              role="timer"
              aria-label={`${timeLeft} seconds left`}
            >
              <span>Time left</span>
              <strong>{timeLeft}s</strong>
            </div>
          )}
        </div>

        <form className="answer-form" onSubmit={submitAnswer}>
          <label htmlFor="word-answer">
            {gameMode === 'multi' && isPlaying ? `${activePlayer.name}, what word comes next?` : 'What word comes next?'}
          </label>
          <div className="input-row">
            <input
              id="word-answer"
              type="text"
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder={isPlaying ? `A word starting with ${startingLetter}` : 'Press Start Game first'}
              disabled={!isPlaying || (isOnline && playerId !== activePlayer?.id)}
              autoComplete="off"
              aria-describedby="game-message"
            />
            <button
              className="submit-button"
              type="submit"
              disabled={!isPlaying || isCheckingWord || (isOnline && playerId !== activePlayer?.id)}
            >
              {isCheckingWord ? 'Checking…' : 'Check word'} {!isCheckingWord && <span aria-hidden="true">→</span>}
            </button>
          </div>
        </form>

        <div
          id="game-message"
          className={`message ${messageType}`}
          role="status"
          aria-live="polite"
        >
          {message || 'Start the game to begin your word chain.'}
        </div>

        <button
          className="start-button"
          type="button"
          onClick={startGame}
          disabled={isCheckingWord || (isOnline && (!isHost || roomStatus !== 'Connected'))}
        >
          <span aria-hidden="true">{isPlaying ? '↻' : '▶'}</span>
          {isOnline && !isHost ? 'Waiting for host' : isPlaying ? 'Restart Game' : gameResult ? 'Play Again' : 'Start Game'}
        </button>
      </section>

      <section className="history-card" aria-label="Used words">
        <div className="history-heading">
          <div>
            <p className="section-label">{gameMode === 'multi' ? 'Everyone’s trail' : 'Your trail'}</p>
            <h2>Used words</h2>
          </div>
          <span className="word-count">{usedWords.length} {usedWords.length === 1 ? 'word' : 'words'}</span>
        </div>
        {trail.length > 0 ? (
          <ol className="word-history">
            {trail.map((entry, index) => {
              const owner = players.find((player) => player.id === entry.playerId);
              return (
                <li className={index === trail.length - 1 ? 'active-word' : ''} key={`${entry.word}-${index}`}>
                  <span className="word-number">{String(index + 1).padStart(2, '0')}</span>
                  <span>{entry.word}</span>
                  <small>{owner ? (gameMode === 'multi' ? owner.name : 'You') : 'Start'}</small>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="empty-history">
            <span aria-hidden="true">✦</span>
            <p>Your word trail will appear here.</p>
          </div>
        )}
      </section>

      <p className="tip"><span aria-hidden="true">💡</span> Tip: You have 10 seconds to submit each word.</p>
    </main>
  );
}

export default Game;

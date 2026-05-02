const socket = io();

let userName = localStorage.getItem('username') || prompt('What is your name?');
localStorage.setItem('username', userName);

if (!localStorage.getItem('number')) {
    localStorage.setItem('number', Math.floor(Math.random() * 10000));
}

const CURRENT_VERSION = '2';

if (localStorage.getItem('version') !== CURRENT_VERSION) {
    localStorage.clear();
    localStorage.setItem('version', CURRENT_VERSION);
    location.reload();
}

const myPersistentId = localStorage.getItem('number');
document.getElementById('logo').innerHTML = 'ID: ' + myPersistentId;

const messageInput = document.getElementById('message');
const submitButton = document.getElementById('submit');
const chatDiv = document.getElementById('chat');

let myId = null;
let currentRoom = null;
const chats = JSON.parse(localStorage.getItem('chats')) || {};
let myRooms = JSON.parse(localStorage.getItem('myRooms')) || [];


function escapeHtml(str) {
    return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function saveChats() {
    localStorage.setItem('chats', JSON.stringify(chats));
}

function renderChat(roomId) {
    chatDiv.innerHTML = (chats[roomId] || []).map(msg => `
        <div class="message-${msg.isMe ? 'me' : 'others'}">
            ${escapeHtml(msg.text)} -${escapeHtml(msg.userName)}
        </div>
    `).join('');
    chatDiv.scrollTop = chatDiv.scrollHeight;
}

function addRoomToSidebar(roomId, targetName = roomId) {
    const existing = document.querySelector(`[data-room="${roomId}"]`);
    if (existing) return;

    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.className = 'room';
    btn.dataset.room = roomId;
    btn.textContent = targetName;
    btn.addEventListener('click', () => {
        btn.style.backgroundColor = '';
        currentRoom = roomId;
        messageInput.disabled = false;
        messageInput.placeholder = 'Type a message...';
        renderChat(roomId);
        socket.emit('switch room', roomId);
    });
    li.appendChild(btn);
    document.getElementById('allchats').appendChild(li);
}

myRooms.forEach(roomId => addRoomToSidebar(roomId));

socket.on('connect', () => {
    myId = socket.id;
    socket.emit('register user', { userName, userId: myPersistentId });
    Notification.requestPermission();
});

document.getElementById('connect').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const targetId = e.target.value.trim();
    if (!targetId) return;
    socket.emit('join room', targetId);
    e.target.value = '';
});

socket.on('room error', (msg) => {
    alert(msg);
});

socket.on('pending messages', ({senders, senderIds}) => {
    console.log(senders, senderIds);
    let fullArray = [];
    for(let i = 0; i < senders.length; i++){
        fullArray.push(senders[i] + ' ID: ' + senderIds[i])
    }
    alert(`You have pending messages from: ${fullArray.join(', ')}`);
});

socket.on('room history', (messages) => {
    if (!currentRoom) return;
    chats[currentRoom] = messages.map(msg => ({
        text: msg.text,
        userName: msg.userName,
        isMe: msg.senderId === myPersistentId
    }));
    saveChats();
    renderChat(currentRoom);
});

socket.on('joined room', ({ roomId, targetName }) => {
    currentRoom = roomId;
    messageInput.disabled = false;
    messageInput.placeholder = 'Type a message...';

    if (!myRooms.includes(roomId)) {
        myRooms.push(roomId);
        localStorage.setItem('myRooms', JSON.stringify(myRooms));
        addRoomToSidebar(roomId, targetName);
    }

    renderChat(roomId);
});

socket.on('chat message', (data) => {
    const isMe = data.senderId === myId;

    if (!chats[data.roomId]) chats[data.roomId] = [];
    chats[data.roomId].push({ text: data.text, userName: data.userName, isMe });
    saveChats();

    if (data.roomId === currentRoom) {
        chatDiv.innerHTML += `
            <div class="message-${isMe ? 'me' : 'others'}">
                ${escapeHtml(data.text)} -${escapeHtml(data.userName)}
            </div>
        `;
        chatDiv.scrollTop = chatDiv.scrollHeight;
    } else {
        const btn = document.querySelector(`[data-room="${data.roomId}"]`);
        if (btn) btn.style.backgroundColor = '#4CAF50';

        if (Notification.permission === 'granted') {
            new Notification(`New message from ${data.userName}`, {
                body: data.text
            });
        }
    }
});

function sendMessage() {
    const text = messageInput.value;
    if (!text.trim() || !currentRoom) return;
    socket.emit('chat message', { text, userName });
    messageInput.value = '';
}

submitButton.addEventListener('click', sendMessage);
messageInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') sendMessage();
});

let sidebar = 'open';
document.getElementById('menu').addEventListener('click', () => {
    if (sidebar === 'open') {
        sidebar = 'closed';
        document.getElementById('sidebar').style.width = '0px';
        document.getElementById('sidebar').style.padding = '0px';
        document.getElementById('menu').style.transform = 'translate(-170px, -25px)';
    } else {
        sidebar = 'open';
        document.getElementById('sidebar').style.width = '220px';
        document.getElementById('sidebar').style.padding = '20px 10px';
        document.getElementById('menu').style.transform = 'translate(0px, 0px)';
    }
});
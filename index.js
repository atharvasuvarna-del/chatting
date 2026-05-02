const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Database = require('better-sqlite3');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const db = new Database('chat.db');

app.use(express.static(__dirname));

db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        roomId TEXT,
        senderSocketId TEXT,
        senderPersistentId TEXT,
        userName TEXT,
        text TEXT,
        delivered INTEGER DEFAULT 0,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS registered_users (
        persistentId TEXT PRIMARY KEY,
        userName TEXT,
        lastSeen DATETIME DEFAULT CURRENT_TIMESTAMP
    )
`);

const users = {};

io.on('connection', (socket) => {

    socket.on('register user', ({ userName, userId }) => {
        users[userId] = { socketId: socket.id, name: userName };

        db.prepare(`
            INSERT INTO registered_users (persistentId, userName, lastSeen)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(persistentId) DO UPDATE SET userName = ?, lastSeen = CURRENT_TIMESTAMP
        `).run(userId, userName, userName);

        const pending = db.prepare(`
            SELECT * FROM messages WHERE roomId LIKE ? AND delivered = 0
        `).all(`%${userId}%`);

        if (pending.length > 0) {
            console.log(pending)
            const senders = [...new Set(pending.map(msg => msg.userName))];
            const senderIds = [...new Set(pending.map(msg => msg.senderPersistentId))];
            socket.emit('pending messages', {senders: senders, senderIds: senderIds});
        }

        pending.forEach(msg => {
            socket.emit('chat message', {
                text: msg.text,
                userName: msg.userName,
                senderId: msg.senderSocketId,
                roomId: msg.roomId
            });
            db.prepare(`UPDATE messages SET delivered = 1 WHERE id = ?`).run(msg.id);
        });
    });

    socket.on('join room', (targetPersistentId) => {
        const myEntry = Object.entries(users).find(([, data]) => data.socketId === socket.id);
        if (!myEntry) return;

        const targetExists = db.prepare(`
            SELECT * FROM registered_users WHERE persistentId = ?
        `).get(targetPersistentId);

        if (!targetExists) {
            socket.emit('room error', 'User not found');
            return;
        }

        const myPersistentId = myEntry[0];
        const roomId = [myPersistentId, targetPersistentId].sort().join('-');

        socket.rooms.forEach(room => {
            if (room !== socket.id) socket.leave(room);
        });
        socket.join(roomId);

        const history = db.prepare(`
            SELECT * FROM messages WHERE roomId = ? ORDER BY timestamp ASC
        `).all(roomId);

        socket.emit('room history', history.map(msg => ({
            text: msg.text,
            userName: msg.userName,
            senderId: msg.senderPersistentId,
            roomId: msg.roomId
        })));

        socket.emit('joined room', {roomId: roomId, targetName: targetExists.userName});

        const targetEntry = users[targetPersistentId];
        if (targetEntry) {
            const targetSocket = io.sockets.sockets.get(targetEntry.socketId);
            if (targetSocket) {
                targetSocket.rooms.forEach(room => {
                    if (room !== targetSocket.id) targetSocket.leave(room);
                });
                targetSocket.join(roomId);
                targetSocket.emit('joined room', {roomId:roomId, targetName: myEntry[1].name});
                targetSocket.emit('room history', history.map(msg => ({
                    text: msg.text,
                    userName: msg.userName,
                    senderId: msg.senderPersistentId,
                    roomId: msg.roomId
                })));
            }
        }
    });

    socket.on('switch room', (roomId) => {
        socket.rooms.forEach(room => {
            if (room !== socket.id) socket.leave(room);
        });
        socket.join(roomId);

        const history = db.prepare(`
            SELECT * FROM messages WHERE roomId = ? ORDER BY timestamp ASC
        `).all(roomId);

        socket.emit('room history', history.map(msg => ({
            text: msg.text,
            userName: msg.userName,
            senderId: msg.senderPersistentId,
            roomId: msg.roomId
        })));
    });

    socket.on('chat message', (msg) => {
        const room = [...socket.rooms].find(r => r !== socket.id);
        if (!room) return;

        const myEntry = Object.entries(users).find(([, data]) => data.socketId === socket.id);
        if (!myEntry) return;
        const myPersistentId = myEntry[0];
        const targetPersistentId = room.replace(`${myPersistentId}-`, '').replace(`-${myPersistentId}`, '');

        const targetEntry = users[targetPersistentId];
        const targetSocket = targetEntry ? io.sockets.sockets.get(targetEntry.socketId) : null;
        const targetInRoom = targetSocket ? [...targetSocket.rooms].includes(room) : false;

        db.prepare(`
            INSERT INTO messages (roomId, senderSocketId, senderPersistentId, userName, text, delivered)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(room, socket.id, myPersistentId, msg.userName, msg.text, targetInRoom ? 1 : 0);

        if (targetInRoom) {
            io.to(room).emit('chat message', {
                text: msg.text,
                userName: msg.userName,
                senderId: socket.id,
                roomId: room
            });
        } else {
            socket.emit('chat message', {
                text: msg.text,
                userName: msg.userName,
                senderId: socket.id,
                roomId: room
            });
            if (targetSocket) {
                targetSocket.emit('chat message', {
                    text: msg.text,
                    userName: msg.userName,
                    senderId: socket.id,
                    roomId: room
                });
            }
        }
    });

    socket.on('disconnect', () => {
        const entry = Object.entries(users).find(([, data]) => data.socketId === socket.id);
        if (entry) delete users[entry[0]];
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT);
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.10.0/firebase-app.js";
import { 
    getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut, 
    setPersistence, browserSessionPersistence
} from "https://www.gstatic.com/firebasejs/10.10.0/firebase-auth.js";
import { 
    getFirestore, collection, doc, setDoc, getDoc, updateDoc, deleteDoc, addDoc, 
    onSnapshot, query, orderBy, arrayUnion, arrayRemove
} from "https://www.gstatic.com/firebasejs/10.10.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCXU1ymqfOeHD7wiDsUL5M3aVTUgTfS5Nc",
  authDomain: "zeta-23fe6.firebaseapp.com",
  projectId: "zeta-23fe6",
  storageBucket: "zeta-23fe6.firebasestorage.app",
  messagingSenderId: "1821128469",
  appId: "1:1821128469:web:6456ec31d765faf267db1c",
  measurementId: "G-P71NKGEMRS"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();

// 개발자(관리자) 이메일 설정
const ADMIN_EMAIL = "copycat.4269@gmail.com";

let loggedInUser = null; 
let posts = [];
let users = {};
let unsubscribePosts = null;
let unsubscribeUsers = null;

let expandedPosts = new Set(); 
let openComments = new Set(); 
let currentSort = 'newest'; 
let editingPostId = null; 
let editingCommentId = null; 
let postImageBase64 = ""; 

let currentCols = getColCount();
function getColCount() {
    if (window.innerWidth >= 1024) return 3; 
    if (window.innerWidth >= 768) return 2;  
    return 1;
}

window.addEventListener('resize', () => {
    if (currentCols !== getColCount()) {
        currentCols = getColCount();
        renderPosts();
    }
});

setPersistence(auth, browserSessionPersistence);

document.addEventListener('DOMContentLoaded', () => setupEventListeners());

// [보안] XSS 방어용 함수
function escapeHTML(str) {
    if(!str) return '';
    return str.replace(/[&<>'"]/g, tag => ({'&': '&amp;','<': '&lt;','>': '&gt;',"'": '&#39;','"': '&quot;'}[tag]));
}

function timeAgo(timestamp) {
    const seconds = Math.floor((new Date() - timestamp) / 1000);
    if (seconds < 60) return "방금 전";
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}분 전`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}시간 전`;
    const days = Math.floor(hours / 24);
    return `${days}일 전`;
}

function generateId() {
    return Math.random().toString(36).substr(2, 9) + Date.now().toString(36);
}

onAuthStateChanged(auth, async (user) => {
    if (user) {
        loggedInUser = user.email;
        const userRef = doc(db, 'users', loggedInUser);
        const userSnap = await getDoc(userRef);
        
        if (!userSnap.exists()) {
            const newUserInfo = { nickname: user.displayName || loggedInUser.split('@')[0], profilePic: user.photoURL || '', banned: false };
            await setDoc(userRef, newUserInfo);
            users[loggedInUser] = newUserInfo;
        } else {
            users[loggedInUser] = userSnap.data();
        }
        
        initUI(true);
        listenToPosts();
        listenToUsers();
    } else {
        loggedInUser = null;
        if (unsubscribePosts) unsubscribePosts();
        if (unsubscribeUsers) unsubscribeUsers();
        initUI(false);
    }
});

function listenToUsers() {
    unsubscribeUsers = onSnapshot(collection(db, 'users'), (snapshot) => {
        snapshot.docs.forEach(doc => {
            users[doc.id] = doc.data();
        });
    });
}

function listenToPosts() {
    const q = query(collection(db, 'posts'), orderBy('timestamp', 'desc'));
    unsubscribePosts = onSnapshot(q, (snapshot) => {
        posts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        renderPosts();
    });
}

function setupEventListeners() {
    const addEv = (id, evt, fn) => document.getElementById(id)?.addEventListener(evt, fn);
    
    addEv('google-login-btn', 'click', () => signInWithPopup(auth, googleProvider));
    addEv('nav-logout-btn', 'click', () => signOut(auth));
    addEv('profile-form', 'submit', saveProfile);
    addEv('profile-upload', 'change', previewImage);
    
    addEv('logo-home-btn', 'click', () => toggleView('home'));
    addEv('nav-home-btn', 'click', () => toggleView('home'));
    addEv('nav-board-btn', 'click', () => toggleView('board'));
    addEv('nav-write-btn', 'click', () => toggleView('write'));
    addEv('user-status', 'click', () => toggleView('profile'));
    
    addEv('nav-admin-btn', 'click', () => window.location.href = 'admin.html');
    addEv('go-to-board-btn', 'click', () => toggleView('board'));
    addEv('go-to-write-btn', 'click', () => toggleView('write'));

    addEv('search-input', 'input', renderPosts);
    addEv('create-post-btn', 'click', createPost);
    addEv('post-image-upload', 'change', handlePostImageUpload);

    document.querySelectorAll('.sort-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            currentSort = e.currentTarget.dataset.sort;
            document.querySelectorAll('.sort-btn').forEach(b => {
                b.classList.remove('bg-[#a855f7]', 'text-white', 'shadow-lg');
                b.classList.add('text-zinc-500');
            });
            e.currentTarget.classList.add('bg-[#a855f7]', 'text-white', 'shadow-lg');
            e.currentTarget.classList.remove('text-zinc-500');
            renderPosts();
        });
    });

    document.getElementById('post-list')?.addEventListener('click', async (e) => {
        const titleArea = e.target.closest('.post-header-area');
        
        if (titleArea && !e.target.closest('button, input, textarea')) {
            const postId = titleArea.dataset.postid;
            if (editingPostId === postId) return;

            if (!expandedPosts.has(postId)) {
                expandedPosts.add(postId);
                const post = posts.find(p => p.id === postId);
                await updateDoc(doc(db, 'posts', postId), { views: (post.views || 0) + 1 });
            } else {
                expandedPosts.delete(postId);
                renderPosts();
            }
            return;
        }

        const btn = e.target.closest('button');
        if (!btn) return;
        
        const postId = btn.dataset.postid;
        const commentId = btn.dataset.commentid;

        if (btn.classList.contains('like-post-btn')) toggleLike(postId);
        if (btn.classList.contains('del-post-btn')) deletePost(postId);
        if (btn.classList.contains('pin-post-btn')) togglePin(postId); 
        
        if (btn.classList.contains('edit-post-btn')) { editingPostId = postId; renderPosts(); }
        if (btn.classList.contains('cancel-edit-post')) { editingPostId = null; renderPosts(); }
        if (btn.classList.contains('save-edit-post')) saveEditPost(postId);

        if (btn.classList.contains('comment-toggle-summary')) {
            if (openComments.has(postId)) openComments.delete(postId);
            else openComments.add(postId);
        }

        if (btn.classList.contains('comment-submit-btn')) addComment(postId, btn);
        if (btn.classList.contains('like-comment-btn')) toggleCommentLike(postId, commentId);
        if (btn.classList.contains('del-comment-btn')) deleteComment(postId, commentId);
        
        if (btn.classList.contains('edit-comment-btn')) { editingCommentId = commentId; renderPosts(); }
        if (btn.classList.contains('cancel-edit-comment')) { editingCommentId = null; renderPosts(); }
        if (btn.classList.contains('save-edit-comment')) saveEditComment(postId, commentId, btn);
        
        if (btn.classList.contains('reply-toggle-btn')) {
            const form = document.getElementById(`reply-form-${commentId}`);
            form.classList.toggle('hidden');
        }
        if (btn.classList.contains('reply-submit-btn')) addReply(postId, commentId, btn);
    });
}

function handlePostImageUpload(e) {
    const file = e.target.files[0];
    if (file) {
        if (file.size > 1048576) return alert("이미지 용량이 너무 큽니다. (1MB 이하 권장)");
        const reader = new FileReader();
        reader.onload = ev => {
            postImageBase64 = ev.target.result;
            const imgPreview = document.getElementById('post-image-preview');
            imgPreview.src = postImageBase64; // base64는 내부 생성 데이터라 직접 할당 안전
            imgPreview.classList.remove('hidden');
        };
        reader.readAsDataURL(file);
    }
}

function initUI(isLoggedIn) {
    document.getElementById('auth-view').classList.toggle('hidden', isLoggedIn);
    document.getElementById('main-nav').classList.toggle('hidden', !isLoggedIn);
    document.getElementById('user-status').classList.toggle('hidden', !isLoggedIn);
    
    const adminBtn = document.getElementById('nav-admin-btn');
    if (adminBtn) {
        if (isLoggedIn && loggedInUser === ADMIN_EMAIL) adminBtn.classList.remove('hidden');
        else adminBtn.classList.add('hidden');
    }

    const logo = document.getElementById('logo-home-btn');
    if (logo) {
        if (isLoggedIn) {
            logo.classList.remove('hidden');
            logo.classList.add('md:block'); 
        } else {
            logo.classList.add('hidden');
            logo.classList.remove('md:block'); 
        }
    }

    const divider = document.getElementById('nav-divider');
    if(divider) divider.classList.toggle('hidden', !isLoggedIn);

    if (isLoggedIn && users[loggedInUser]) {
        // [보안] innerText는 자체적으로 이스케이프 되지만 이중 방어
        document.getElementById('current-display-name').innerText = escapeHTML(users[loggedInUser].nickname);
        const img = document.getElementById('nav-profile-img');
        if (users[loggedInUser].profilePic) {
            // DOM 속성에 직접 할당할 때는 브라우저가 처리하므로 원본 할당
            img.src = users[loggedInUser].profilePic; 
            img.classList.remove('hidden');
        }
        toggleView('home');
    } else {
        document.getElementById('home-view').classList.add('hidden');
        document.getElementById('board-view').classList.add('hidden');
        document.getElementById('write-view').classList.add('hidden');
        document.getElementById('profile-view').classList.add('hidden');
    }
}

function toggleView(view) {
    if (view === 'write' && users[loggedInUser]?.banned) {
        return alert("관리자에 의해 차단되어 글을 작성할 수 없습니다.");
    }

    document.getElementById('home-view').classList.toggle('hidden', view !== 'home');
    document.getElementById('board-view').classList.toggle('hidden', view !== 'board');
    document.getElementById('write-view').classList.toggle('hidden', view !== 'write');
    document.getElementById('profile-view').classList.toggle('hidden', view !== 'profile');
    
    window.scrollTo({ top: 0, behavior: 'smooth' });
    
    const activeClass = "text-white font-bold text-base transition";
    const inactiveClass = "text-zinc-500 font-bold text-base transition hover:text-white";

    ['home', 'board', 'write'].forEach(v => {
        const btn = document.getElementById(`nav-${v}-btn`);
        if (btn) btn.className = (view === v) ? activeClass : inactiveClass;
    });

    if (view === 'profile') {
        document.getElementById('edit-nickname').value = users[loggedInUser].nickname || '';
        document.getElementById('edit-profile-preview').src = users[loggedInUser].profilePic || 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='; 
    }
}

function previewImage(event) {
    const file = event.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = e => document.getElementById('edit-profile-preview').src = e.target.result;
        reader.readAsDataURL(file);
    }
}

async function saveProfile(e) {
    e.preventDefault();
    const newNick = document.getElementById('edit-nickname').value.trim();
    const fileInput = document.getElementById('profile-upload');

    if (newNick) users[loggedInUser].nickname = newNick;
    if (fileInput.files[0]) {
        const reader = new FileReader();
        reader.onload = async (ev) => {
            users[loggedInUser].profilePic = ev.target.result;
            await syncProfileData();
        };
        reader.readAsDataURL(fileInput.files[0]);
    } else {
        await syncProfileData();
    }
}

async function syncProfileData() {
    await updateDoc(doc(db, 'users', loggedInUser), { nickname: users[loggedInUser].nickname, profilePic: users[loggedInUser].profilePic });
    initUI(true);
}

async function togglePin(postId) {
    const post = posts.find(p => p.id === postId);
    await updateDoc(doc(db, 'posts', postId), { pinned: !post.pinned });
}

async function createPost() {
    if (users[loggedInUser]?.banned) return alert("차단된 계정입니다.");
    
    const title = document.getElementById('post-title').value.trim();
    const content = document.getElementById('post-content').value.trim();
    if (!title || !content) return alert('제목과 내용을 모두 작성해주세요.');

    await addDoc(collection(db, 'posts'), {
        title, content,
        image: postImageBase64,
        authorId: loggedInUser,
        authorName: users[loggedInUser].nickname,
        authorPic: users[loggedInUser].profilePic || '',
        timestamp: Date.now(),
        views: 0,
        likedBy: [], comments: [],
        pinned: false 
    });
    
    document.getElementById('post-title').value = '';
    document.getElementById('post-content').value = '';
    document.getElementById('post-image-upload').value = '';
    document.getElementById('post-image-preview').src = '';
    document.getElementById('post-image-preview').classList.add('hidden');
    postImageBase64 = "";
    toggleView('board');
}

async function deletePost(postId) {
    if (!confirm('정말 이 기록을 삭제하시겠습니까?')) return;
    await deleteDoc(doc(db, 'posts', postId));
}

async function saveEditPost(postId) {
    const newTitle = document.getElementById(`edit-post-title-${postId}`).value.trim();
    const newContent = document.getElementById(`edit-post-content-${postId}`).value.trim();
    if(newTitle && newContent) {
        editingPostId = null; 
        await updateDoc(doc(db, 'posts', postId), { title: newTitle, content: newContent });
        renderPosts();
    }
}

async function toggleLike(postId) {
    const post = posts.find(p => p.id === postId);
    const postRef = doc(db, 'posts', postId);
    if (post.likedBy.includes(loggedInUser)) await updateDoc(postRef, { likedBy: arrayRemove(loggedInUser) });
    else await updateDoc(postRef, { likedBy: arrayUnion(loggedInUser) });
}

async function addComment(postId, btn) {
    if (users[loggedInUser]?.banned) return alert("차단되어 댓글을 작성할 수 없습니다.");
    
    const input = btn.previousElementSibling;
    const text = input.value.trim();
    if (!text) return;

    const newComment = {
        id: generateId(), parentId: null,
        authorId: loggedInUser, author: users[loggedInUser].nickname, pic: users[loggedInUser].profilePic,
        text, timestamp: Date.now(), likedBy: []
    };
    
    openComments.add(postId);
    await updateDoc(doc(db, 'posts', postId), { comments: arrayUnion(newComment) });
}

async function addReply(postId, parentId, btn) {
    if (users[loggedInUser]?.banned) return alert("차단되어 대댓글을 작성할 수 없습니다.");

    const input = btn.previousElementSibling;
    const text = input.value.trim();
    if (!text) return;

    const newReply = {
        id: generateId(), parentId: parentId,
        authorId: loggedInUser, author: users[loggedInUser].nickname, pic: users[loggedInUser].profilePic,
        text, timestamp: Date.now(), likedBy: []
    };
    openComments.add(postId);
    await updateDoc(doc(db, 'posts', postId), { comments: arrayUnion(newReply) });
}

async function toggleCommentLike(postId, commentId) {
    const post = posts.find(p => p.id === postId);
    const commentsCopy = [...post.comments];
    const idx = commentsCopy.findIndex(c => c.id === commentId);
    if (idx === -1) return;

    if (commentsCopy[idx].likedBy.includes(loggedInUser)) {
        commentsCopy[idx].likedBy = commentsCopy[idx].likedBy.filter(u => u !== loggedInUser);
    } else {
        commentsCopy[idx].likedBy.push(loggedInUser);
    }
    openComments.add(postId);
    await updateDoc(doc(db, 'posts', postId), { comments: commentsCopy });
}

async function deleteComment(postId, commentId) {
    if (!confirm('댓글을 삭제하시겠습니까?')) return;
    const post = posts.find(p => p.id === postId);
    const commentsCopy = post.comments.filter(c => c.id !== commentId && c.parentId !== commentId); 
    openComments.add(postId);
    await updateDoc(doc(db, 'posts', postId), { comments: commentsCopy });
}

async function saveEditComment(postId, commentId, btn) {
    const input = btn.closest('.edit-comment-area').querySelector('input');
    const newText = input.value.trim();
    if (!newText) return;

    const post = posts.find(p => p.id === postId);
    const commentsCopy = [...post.comments];
    const idx = commentsCopy.findIndex(c => c.id === commentId);
    if (idx > -1) {
        commentsCopy[idx].text = newText;
        editingCommentId = null;
        openComments.add(postId);
        await updateDoc(doc(db, 'posts', postId), { comments: commentsCopy });
        renderPosts();
    }
}

function renderPosts() {
    const list = document.getElementById('post-list');
    if (!list) return;

    const keyword = document.getElementById('search-input')?.value.toLowerCase() || '';
    list.innerHTML = '';

    const colsContainers = [];
    for (let i = 0; i < currentCols; i++) {
        const col = document.createElement('div');
        col.className = 'flex flex-col gap-6 flex-1 w-full';
        colsContainers.push(col);
        list.appendChild(col);
    }

    let filtered = posts.filter(p => p.title?.toLowerCase().includes(keyword) || p.content?.toLowerCase().includes(keyword));

    filtered.sort((a, b) => {
        if (a.pinned && !b.pinned) return -1;
        if (!a.pinned && b.pinned) return 1;
        
        if (currentSort === 'oldest') {
            return a.timestamp - b.timestamp;
        } else if (currentSort === 'popular') {
            const scoreA = ((a.views || 0) + (a.likedBy?.length || 0)) / 2;
            const scoreB = ((b.views || 0) + (b.likedBy?.length || 0)) / 2;
            return scoreB - scoreA;
        } else { 
            return b.timestamp - a.timestamp;
        }
    });

    filtered.forEach((post, index) => {
        const isAdmin = loggedInUser === ADMIN_EMAIL;
        const isAuthor = loggedInUser === post.authorId || isAdmin;
        
        const isLiked = post.likedBy.includes(loggedInUser);
        const isExpanded = expandedPosts.has(post.id);
        const isEditing = editingPostId === post.id;
        const viewsCount = post.views || 0;
        
        const parentComments = post.comments.filter(c => !c.parentId);
        const replies = post.comments.filter(c => c.parentId);

        const card = document.createElement('div');
        card.className = `reason-card p-6 rounded-3xl relative glass-card ${post.pinned ? 'border-2 border-yellow-400 shadow-[0_0_15px_rgba(250,204,21,0.2)]' : ''}`;

        // [보안] 텍스트뿐만 아니라 img태그의 src 속성에 들어가는 변수에도 escapeHTML을 모두 적용하여 악의적인 코드 주입 원천 차단
        let html = `
            <div class="post-header-area ${!isExpanded ? 'cursor-pointer hover:bg-white/5 rounded-xl transition p-2 -m-2' : ''}" data-postid="${post.id}">
                ${post.pinned ? '<div class="text-xs font-bold text-yellow-400 mb-3 flex items-center gap-1">고정</div>' : ''}
                <div class="flex justify-between items-start mb-4">
                    <div class="flex items-center gap-3">
                        <img src="${escapeHTML(post.authorPic) || 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='}" class="w-10 h-10 rounded-full object-cover border-2 border-[#a855f7]">
                        <div>
                            <div class="text-[#a855f7] font-bold text-base">${escapeHTML(post.authorName)} ${post.authorId === ADMIN_EMAIL ? '<span class="text-xs bg-[#a855f7] text-white px-2 py-0.5 rounded-full ml-1">Admin</span>' : ''}</div>
                            <div class="text-zinc-500 text-xs">${timeAgo(post.timestamp)}</div>
                        </div>
                    </div>
                </div>
        `;

        if (isEditing) {
            html += `
                <div class="space-y-3 mb-4">
                    <input type="text" id="edit-post-title-${post.id}" value="${escapeHTML(post.title)}" class="text-lg bg-black/50 border border-white/10 w-full p-2 rounded">
                    <textarea id="edit-post-content-${post.id}" rows="4" class="text-base bg-black/50 border border-white/10 w-full p-2 rounded resize-none">${escapeHTML(post.content)}</textarea>
                    <div class="flex justify-end gap-2">
                        <button data-postid="${post.id}" class="cancel-edit-post px-4 py-2 bg-white/10 hover:bg-white/20 rounded-lg text-sm text-white transition">취소</button>
                        <button data-postid="${post.id}" class="save-edit-post px-4 py-2 bg-[#a855f7] hover:bg-[#9333ea] text-white rounded-lg font-bold text-sm transition">저장</button>
                    </div>
                </div>
            `;
        } else {
            html += `
                <h3 class="text-xl font-bold text-white break-words mb-2 leading-tight">${escapeHTML(post.title)}</h3>
                <div class="flex gap-4 text-xs text-zinc-500 mb-2 font-semibold">
                    <span>조회 ${viewsCount}</span>
                    <span>댓글 ${post.comments.length}</span>
                    <span class="${isLiked ? 'text-[#a855f7]' : ''}">좋아요 ${post.likedBy.length}</span>
                </div>
            `;
        }
        
        html += `</div>`; 

        if (isExpanded && !isEditing) {
            html += `<div class="mt-4 border-t border-white/10 pt-4">`;
            
            if (post.image) {
                // [보안] 이미지 src 보안
                html += `<img src="${escapeHTML(post.image)}" class="post-attached-image" alt="첨부 이미지">`;
            }
            
            html += `<p class="text-zinc-300 text-base mb-6 break-words leading-relaxed">${escapeHTML(post.content).replace(/\n/g, '<br>')}</p>`;
            
            html += `<div class="flex justify-between items-center mb-6">
                <button data-postid="${post.id}" class="like-post-btn ${isLiked ? 'bg-[#a855f7] text-white border-[#a855f7]' : 'text-[#a855f7] border-white/10 hover:border-[#a855f7]'} flex items-center gap-1.5 px-4 py-1.5 rounded-full border transition font-bold text-sm">
                    ♥ <span>${post.likedBy.length}</span>
                </button>
                <div class="flex gap-2">
                    ${isAdmin ? `
                        <button data-postid="${post.id}" class="pin-post-btn text-yellow-500 hover:text-yellow-400 text-sm transition font-bold mr-2">${post.pinned ? '고정해제' : '고정'}</button>
                    ` : ''}
                    ${isAuthor ? `
                        <button data-postid="${post.id}" class="edit-post-btn text-zinc-500 hover:text-white text-sm transition">수정</button>
                        <button data-postid="${post.id}" class="del-post-btn text-zinc-500 hover:text-red-400 text-sm transition">삭제</button>
                    ` : ''}
                </div>
            </div>`;
            
            const isCommentsOpen = openComments.has(post.id) ? 'open' : '';
            
            html += `
            <details class="text-base bg-black/30 p-4 rounded-xl border border-white/5" ${isCommentsOpen}>
                <summary class="comment-toggle-summary text-[#a855f7] hover:text-[#9333ea] flex items-center gap-2 cursor-pointer transition text-sm font-bold">
                    댓글 보기 (${post.comments.length})
                </summary>
                
                <div class="space-y-4 mt-4 mb-4">
            `;

            parentComments.forEach(c => {
                const isCommentAuthor = loggedInUser === c.authorId || isAdmin;
                const isCommentLiked = c.likedBy && c.likedBy.includes(loggedInUser);
                const childReplies = replies.filter(r => r.parentId === c.id);
                const isCommentEditing = editingCommentId === c.id;

                html += `
                    <div class="relative pb-2 border-b border-white/5 last:border-0">
                        <div class="flex gap-3">
                            <img src="${escapeHTML(c.pic) || 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='}" class="w-8 h-8 rounded-full object-cover border border-[#a855f7]/50">
                            <div class="flex-1">
                                <div class="flex justify-between items-center">
                                    <span class="text-[#a855f7] font-bold text-sm">${escapeHTML(c.author)} ${c.authorId === ADMIN_EMAIL ? '<span class="text-[10px] bg-[#a855f7] text-white px-1.5 py-0 rounded ml-1">Admin</span>' : ''}</span>
                                    <div class="flex items-center gap-3">
                                        <span class="text-xs text-zinc-500">${timeAgo(c.timestamp)}</span>
                                        <button data-postid="${post.id}" data-commentid="${c.id}" class="like-comment-btn ${isCommentLiked ? 'text-red-500' : 'text-zinc-500'} hover:scale-125 transition text-xs">♥ ${c.likedBy?.length || 0}</button>
                                    </div>
                                </div>
                                
                                ${isCommentEditing ? `
                                    <div class="edit-comment-area mt-2 flex gap-2">
                                        <input type="text" value="${escapeHTML(c.text)}" class="flex-1 py-1 px-2 text-sm bg-black/50 border border-white/10 rounded text-white">
                                        <button data-postid="${post.id}" data-commentid="${c.id}" class="save-edit-comment text-xs bg-[#a855f7] text-white px-2 rounded font-bold">저장</button>
                                        <button class="cancel-edit-comment text-xs bg-white/10 text-white px-2 rounded">취소</button>
                                    </div>
                                ` : `
                                    <div class="text-zinc-300 mt-1 mb-2 break-words text-sm">${escapeHTML(c.text)}</div>
                                `}

                                <div class="flex gap-3 text-xs">
                                    <button data-commentid="${c.id}" class="reply-toggle-btn text-zinc-500 hover:text-white transition font-bold">답글 달기</button>
                                    ${isCommentAuthor && !isCommentEditing ? `
                                        <button data-postid="${post.id}" data-commentid="${c.id}" class="edit-comment-btn text-zinc-600 hover:text-white transition">수정</button>
                                        <button data-postid="${post.id}" data-commentid="${c.id}" class="del-comment-btn text-zinc-600 hover:text-red-400 transition">삭제</button>
                                    ` : ''}
                                </div>
                            </div>
                        </div>

                        <div class="ml-10 mt-3 space-y-3">
                            ${childReplies.map(r => {
                                const isReplyAuthor = loggedInUser === r.authorId || isAdmin;
                                const isReplyEditing = editingCommentId === r.id;
                                
                                return `
                                <div class="flex gap-3 relative before:absolute before:-left-6 before:top-4 before:w-4 before:h-px before:bg-white/10">
                                    <img src="${escapeHTML(r.pic) || 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='}" class="w-6 h-6 rounded-full object-cover border border-[#a855f7]/30">
                                    <div class="flex-1 bg-black/40 p-3 rounded-xl border border-white/5">
                                        <div class="flex justify-between items-center">
                                            <span class="text-zinc-400 font-bold text-xs">${escapeHTML(r.author)} ${r.authorId === ADMIN_EMAIL ? '<span class="text-[10px] bg-[#a855f7] text-white px-1.5 py-0 rounded ml-1">Admin</span>' : ''}</span>
                                            <div class="flex items-center gap-2">
                                                <span class="text-xs text-zinc-500">${timeAgo(r.timestamp)}</span>
                                                <button data-postid="${post.id}" data-commentid="${r.id}" class="like-comment-btn ${r.likedBy?.includes(loggedInUser) ? 'text-red-500' : 'text-zinc-500'} text-xs hover:scale-125 transition">♥ ${r.likedBy?.length || 0}</button>
                                            </div>
                                        </div>
                                        
                                        ${isReplyEditing ? `
                                            <div class="edit-comment-area mt-2 flex gap-2">
                                                <input type="text" value="${escapeHTML(r.text)}" class="flex-1 py-1 px-2 text-xs bg-black/50 border border-white/10 rounded text-white">
                                                <button data-postid="${post.id}" data-commentid="${r.id}" class="save-edit-comment text-[10px] bg-[#a855f7] text-white px-2 rounded font-bold">저장</button>
                                                <button class="cancel-edit-comment text-[10px] bg-white/10 text-white px-2 rounded">취소</button>
                                            </div>
                                        ` : `
                                            <div class="text-zinc-400 text-xs mt-1 break-words">${escapeHTML(r.text)}</div>
                                        `}

                                        ${isReplyAuthor && !isReplyEditing ? `
                                            <div class="flex gap-2 text-[10px] mt-2 justify-end">
                                                <button data-postid="${post.id}" data-commentid="${r.id}" class="edit-comment-btn text-zinc-500 hover:text-white">수정</button>
                                                <button data-postid="${post.id}" data-commentid="${r.id}" class="del-comment-btn text-zinc-500 hover:text-red-400">삭제</button>
                                            </div>
                                        ` : ''}
                                    </div>
                                </div>
                                `;
                            }).join('')}

                            <div id="reply-form-${c.id}" class="hidden flex gap-2 mt-2">
                                <input type="text" placeholder="대댓글 입력..." class="flex-1 py-1.5 pl-3 text-xs rounded-lg bg-black/50 border border-white/10 text-white">
                                <button data-postid="${post.id}" data-commentid="${c.id}" class="reply-submit-btn bg-white/10 hover:bg-white/20 text-white px-3 text-xs font-bold rounded-lg transition">등록</button>
                            </div>
                        </div>
                    </div>
                `;
            });

            html += `
                    </div>
                    <div class="flex gap-2 relative mt-4">
                        <input type="text" placeholder="댓글을 남겨주세요..." class="w-full py-2.5 pl-4 pr-16 text-sm rounded-xl bg-black/40 border border-white/10 focus:border-[#a855f7]">
                        <button data-postid="${post.id}" class="comment-submit-btn absolute right-1 top-1 bottom-1 bg-[#a855f7] text-white px-4 rounded-lg hover:bg-[#9333ea] transition font-bold text-sm">등록</button>
                    </div>
                </details>
            </div>`;
        }
        
        card.innerHTML = html;
        colsContainers[index % currentCols].appendChild(card);
    });
}
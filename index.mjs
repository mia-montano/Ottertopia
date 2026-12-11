
import express from 'express';
import mysql from 'mysql2/promise';
import bcrypt from 'bcrypt';
import session from 'express-session'

const app = express();

app.set('view engine', 'ejs');
app.use(express.static('public'));

app.use(express.urlencoded({ extended: true }));

const pool = mysql.createPool({
    host: "mkorvuw3sl6cu9ms.cbetxkdyhwsb.us-east-1.rds.amazonaws.com",
    user: "p8i00djo9ywgn9oj",
    password: "a8tvefeif236p8va",
    database: "qk24r961ww1v9hrc",
    connectionLimit: 10,
    waitForConnections: true
});

app.set('trust proxy', 1) //trust proxy first
app.use(session({
    secret: 'keyboard-cat', //password for lockbox holding every session - realistically should be set to update periodically
    resave: false,
    saveUninitialized: true,
}))


async function apiCall(animalName) {
    try {
        const url = `https://api.api-ninjas.com/v1/animals?name=${encodeURIComponent(animalName)}`;
        const response = await fetch(url, {
            headers: { "X-Api-Key": "6I9EgGCItk8zpQvRLvpT78N3e6PRtraDHehewluu" },
        });


        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const factData = await response.json();
        console.log(factData);

        return factData;

    } catch (err) {
        console.log('error accessing API endpoint');
        return [];
    }
}

async function animalsAndFacts(regionKey) {
    let query = 'SELECT * FROM Animals WHERE regionID = ?';
    let params = [regionKey];

    const [rows] = await pool.query(query, params);
    for (let i = 0; i < rows.length; i++) {
        rows[i].facts = await apiCall(rows[i].name);
    }
    return rows;
}

async function getAnimalById(animalKey) {
    let likesQuery = `SELECT * FROM Animals WHERE animalKey = ?`;
    let params = [animalKey];
    const [rows] = await pool.query(likesQuery, params);
    console.log(rows);

    if (rows.length < 1) {
        return null;
    } else {
        return rows[0];
    }
}

//routes
app.get('/', (req, res) => {
    res.render('home.ejs', { redirect: false, logout: false });
});

app.get('/login', (req, res) => {
    res.render('login.ejs', { error: {} });
});

app.post('/login', async (req, res) => {
    //retireving entered information
    let username = req.body.username;
    let password = req.body.password;

    // const animals = await animalsAndFacts();

    //select user that matches entered username
    let checkUserQuery =
        `SELECT * FROM Accounts 
    WHERE username = ?`;

    let params = [username];
    let [rows] = await pool.query(checkUserQuery, params);

    //if no user is found... they typed in the wrong one
    if (rows.length > 0 && await bcrypt.compare(password, rows[0].password)) {

        req.session.authenticated = true;
        req.session.role = 'admin';
        req.session.username = username; //can add more of these

        // let query = 'SELECT * FROM Animals';
        // const [rows] = await pool.query(query);
        // console.log(rows);
        res.redirect('/regionMap');
    } else {
        let error = "Username or password is incorrect";
        res.render('login.ejs', { error: error });
    }

    //only if they have the correct username and password will it let them see the homepage
})

app.get('/newUser', (req, res) => {
    res.render('newUser.ejs');
})

app.post('/createUser', async (req, res) => {
    let username = req.body.username;
    let password = req.body.password;

    let createUserSql = `INSERT INTO Accounts (username, password) VALUES (?, ?)`;

    let hashedPassword = await bcrypt.hash(password, 10);

    let params = [username, hashedPassword];

    const [rows] = await pool.query(createUserSql, params);

    res.redirect('/login');
});

//this endpoint should contact the database
//and update a animal so it's liked
app.get('/likeAnimal', async (req, res) => {
    //retrieve which animal we're liking
    let animalKey = req.query.animalKey;

    try {
        //needs to be a sql query that actually
        //updates whether the record is liked or not
        /* TODO: write the sql to like the quote */
        let likeSql = "UPDATE Animals SET likes = likes + 1 WHERE animalKey = ?";
        let params = [animalKey];
        const [rows] = await pool.query(likeSql, params);

        //the save worked
        //send a message to the user that save was successful
        res.json({ successful: true });
    } catch (err) {
        //the quote like failed to save
        res.json({ successful: false });
    }
});

app.get('/unlikeAnimal', async (req, res) => {
    //retrieve which animal we're liking
    let animalKey = req.query.animalKey;

    try {
        //needs to be a sql query that actually
        //updates whether the record is liked or not
        /* TODO: write the sql to like the quote */
        let unlikeSql = "UPDATE Animals SET likes = likes - 1 WHERE animalKey = ?";
        let params = [animalKey];
        const [rows] = await pool.query(unlikeSql, params);

        //the save worked
        //send a message to the user that save was successful
        res.json({ successful: true });
    } catch (err) {
        //the quote like failed to save
        res.json({ successful: false });
    }
});

app.get('/regionMap', isUserAuthenticated, async (req, res) => {

    res.render('regionMap.ejs');
})


app.get('/animalList', isUserAuthenticated, async (req, res) => {
    let regionKey = req.query.regionKey;
    let region;

    if (regionKey == 1){
        region = "North America";
    } else if (regionKey == 2) {
        region = "South America";
    } else if (regionKey == 3) {
        region = "Africa";
    } else if (regionKey == 4) {
        region = "Eurasia";
    } else if (regionKey == 5) {
        region = "Australia";
    } 

    let query = 'SELECT * FROM Animals WHERE regionID = ?';
    let params = [regionKey];
    const [rows] = await pool.query(query, params);
    // console.log(rows);

    const animals = await animalsAndFacts(regionKey);

    for (let i = 0; i < rows.length; i++) {
        rows[i].facts = await apiCall(rows[i].name);
    }

    res.render('animalList.ejs', { animals, region });
});

app.get('/logout', isUserAuthenticated, async (req, res) => {
    //destroys session assigned to user
    req.session.destroy(callback => {
        //this is what happens after the session is destroyed
        res.render('home.ejs', { redirect: false, logout: true });
    })
})

app.get("/dbTest", async (req, res) => {
    try {
        const [rows] = await pool.query("SELECT CURDATE()");
        res.send(rows);
    } catch (err) {
        console.error("Database error:", err);
        res.status(500).send("Database error!");
    }
});//dbTest

app.listen(3000, () => {
    console.log("Express server running")
});

//function to check that the user is authenticated
function isUserAuthenticated(req, res, next) {
    if (req.session.authenticated) {
        next();
    } else {
        res.render('home.ejs', { redirect: true, logout: false });
    }
}